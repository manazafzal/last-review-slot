import {canonical,hash,solve,validate,verify,SCOPE} from './solver.mjs';
import {approvalDigest,approvalKey,POLICY,signEnvelope,verifyApproval,verifyEnvelope,verifyHistoricalEnvelope,keyActive,parseCanonicalEnvelope} from './signatures.mjs';
const ID=/^[a-zA-Z0-9_-]{8,80}$/;
const terminal=new Set(['EXECUTING','DONE','CANCELLED','EXPIRED','SUPERSEDED']);
const isHash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const json=x=>x===null?null:JSON.stringify(x);
const functions = Object.freeze({
 snapshot:'SELECT portfolio_v3_proof.snapshot($1) AS result',
 operation:'SELECT portfolio_v3_proof.operation($1) AS result',
 pending:'SELECT portfolio_v3_proof.pending($1) AS result',
 claim:'SELECT portfolio_v3_proof.claim_receipt($1,$2,$3) AS result',
 publish:'SELECT portfolio_v3_proof.publish_receipt($1,$2,$3::jsonb) AS result',
 reserve:'SELECT portfolio_v3_proof.reserve($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11) AS result',
 transition:'SELECT portfolio_v3_proof.transition($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10::jsonb,$11::jsonb,$12) AS result',
});
export function conflictHash(s) {
  return hash({calendarRevision:s.calendarRevision,elapsedThrough:s.elapsedThrough,slots:s.slots,epochs:s.epochs});
}
export class Coordinator {
  // Trusted operator process only. Never directly bind this class to a public endpoint.
  constructor(client,{reviewerKeys,receiptKey,receiptClient=client,deferReceiptIssuance=false,planningMs=2000}) {
    if(!(reviewerKeys instanceof Map)||!receiptKey?.keyId||!receiptKey.privateKey||!receiptKey.publicKey) {
      throw TypeError('Explicit trusted key registry required');
    }
    if(typeof client.query!=='function'||typeof receiptClient.query!=='function')throw TypeError('Database client required');
    this.client=client;this.reviewerKeys=reviewerKeys;this.receiptKey=receiptKey;
    // Production always use a connection pool for publisher, never a caller-supplied transaction.
    if(!('totalCount' in receiptClient))throw TypeError('Receipt publisher must be a separate auto-commit pool');
    this.receiptClient=receiptClient;this.deferReceiptIssuance=deferReceiptIssuance;
    this.planningMs=Math.max(0,Math.min(2000,planningMs));
  }
  async call(name,args,client=this.client) {
    const r=await client.query(functions[name],args);
    if(r.rows.length!==1) throw Error('Bad database response');
    return r.rows[0].result;
  }
  async snapshot(id){return this.call('snapshot',[id])}
  signed(payload,metadata){return signEnvelope('receipt',payload,this.receiptKey.keyId,this.receiptKey.privateKey,metadata)}
  checked(result,expectedHash) {
    if(!result?.payload) return result;
    if(!verifyHistoricalEnvelope('receipt',result,this.receiptKey,Math.floor(Date.now()/1000)).verified ||
      result.payload.requestHash!==expectedHash) throw Error('Untrusted receipt; fail closed');
    return result;
  }
  async recover(operationId,requestHash) {
    const committed=await this.call('operation',[operationId],this.receiptClient);
    if(!committed)return null; // not visible outside transaction: never sign
    if(committed.requestHash!==requestHash)return {status:'CONFLICT'};
    if(hash(committed.payload)!==committed.eventHash||committed.payload.requestHash!==requestHash||
      committed.payload.operationId!==operationId)throw Error('Corrupt committed event');
    if(committed.receipt) {
      if(canonical(committed.receipt.payload)!==canonical(committed.payload))throw Error('Corrupt published receipt');
      return this.checked(committed.receipt,requestHash);
    }
    if(this.deferReceiptIssuance)return {status:'COMMITTED_PENDING_RECEIPT',operationId};
    if(committed.payload.receiptKeyId!==this.receiptKey.keyId||
      committed.payload.receiptSnapshotVersion!==this.receiptKey.snapshotVersion)return {status:'RECEIPT_KEY_UNAVAILABLE'};
    const metadata=await this.call('claim',[operationId,this.receiptKey.keyId,this.receiptKey.snapshotVersion],this.receiptClient);
    if(!keyActive(this.receiptKey,metadata.now)||!keyActive(this.receiptKey,metadata.issuedAt))return {status:'RECEIPT_KEY_NOT_ACTIVE'};
    const receipt=this.signed(committed.payload,metadata); // Only committed event + durable signing claim.
    const published=await this.call('publish',[operationId,committed.eventHash,json(receipt)],this.receiptClient);
    return this.checked(published,requestHash);
  }
  async recoverPending(limit=32) {
    if(!Number.isInteger(limit)||limit<1||limit>64)throw TypeError('Invalid pending limit');
    const pending=await this.call('pending',[limit],this.receiptClient);
    return Promise.all(pending.map(x=>this.recover(x.operationId,x.requestHash)));
  }
  async prior(operationId,requestHash) {return this.recover(operationId,requestHash)}
  async finish(result,operationId,requestHash) {
    if(result?.status!=='COMMITTED')return result;
    if(this.deferReceiptIssuance)return {status:'COMMITTED_PENDING_RECEIPT',operationId};
    return await this.recover(operationId,requestHash)||{status:'UNCOMMITTED_OR_PENDING',operationId};
  }
  validateRequest(r,expected) {
    if(!r||Object.keys(r).sort().join()!==[...expected].sort().join()||
      typeof r.operationId!=='string'||!ID.test(r.operationId)||
      typeof r.caseId!=='string'||!/^[a-z][a-z0-9_-]{0,31}$/.test(r.caseId)||
      !Number.isSafeInteger(r.expectedCalendar)||r.expectedCalendar<0) throw TypeError('Invalid operation envelope');
  }
  async reserve(r) {
    this.validateRequest(r,['operationId','caseId','revision','evidenceHash','expectedCalendar','leaseSeconds','approvals']);
    if(!Number.isInteger(r.leaseSeconds)||r.leaseSeconds<1||r.leaseSeconds>3600||
      !Number.isInteger(r.revision)||!isHash(r.evidenceHash)||!Array.isArray(r.approvals)||r.approvals.length>4||
      Buffer.byteLength(canonical(r.approvals),'utf8')>12000) throw TypeError('Invalid approval collection');
    const requestHash=hash(r), old=await this.prior(r.operationId,requestHash);
    if(old) return old;
    const s=await this.snapshot(r.caseId);
    if(!s.case||s.evidenceHash!==r.evidenceHash||s.case.revision!==r.revision||
      hash(s.case)!==s.evidenceHash) {
      return await this.prior(r.operationId,requestHash)||{status:'STALE_EVIDENCE'};
    }
    // A concurrent identical operation can commit between the initial
    // prior lookup and this snapshot. Re-read the immutable operation
    // record before returning a stale conflict; do not re-execute it.
    if(s.calendarRevision!==r.expectedCalendar) {
      return await this.prior(r.operationId,requestHash)||{status:'STALE_CALENDAR'};
    }
    if(s.reservation) return {status:'ACTIVE_RESERVATION'};
    const c=validate(s.case), accepted=new Map();
    for(const d of c.drafts) if(d.authority==='ALLOW') {
      const matching=r.approvals.map(a=>{try{return typeof a==='string'?parseCanonicalEnvelope(a):a}catch{return null}}).filter(a=>verifyApproval(a,{caseId:c.caseId,revision:c.revision,
        evidenceHash:s.evidenceHash,rosterHash:hash(c.reviewers),calendarRevision:s.calendarRevision,conflictHash:conflictHash(s),draft:d.id,reviewers:c.reviewers.map(x=>x.id)},this.reviewerKeys,s.now));
      if(matching.length===1) accepted.set(d.id,matching[0]);
    }
    if(!accepted.size)return {status:'NO_TRUSTED_APPROVAL'};
    const existing=new Map(c.reserved.map(x=>[x.reviewer+'@'+x.slot,x]));
    for(const x of s.slots) if(c.reviewers.some(y=>y.id===x.reviewer&&y.available.includes(x.slot))) {
      existing.set(x.reviewer+'@'+x.slot,{reviewer:x.reviewer,slot:x.slot});
    }
    const effective={...c,reviewers:c.reviewers.map(x=>({...x,available:x.available.filter(slot=>slot>s.elapsedThrough)})),
      reserved:[...existing.values()].filter(x=>x.slot>s.elapsedThrough),drafts:c.drafts.map(d=>({...d,
      authority:accepted.has(d.id)?'ALLOW':'HOLD'}))};
    const planningStart=performance.now(),deadlineMs=s.nowMs+this.planningMs;
    if(this.planningMs===0)return {status:'COMPUTE_WITHHELD',reason:'TIME_BUDGET'};
    const plan=solve(effective,1250000,this.planningMs);
    if(plan.status==='COMPUTE_WITHHELD')return {status:'COMPUTE_WITHHELD',reason:plan.reason};
    if(!plan.admitted.length)return {status:'HOLD',reason:plan.reason||'NO_FEASIBLE_AUTHORISED_DRAFT',plan};
    if(!verify(effective,plan).ok)throw Error('Plan verification failed');
    if(performance.now()-planningStart>=this.planningMs)return {status:'COMPUTE_WITHHELD',reason:'TIME_BUDGET'};
    const leaseExpires=s.now+r.leaseSeconds;
    const approvalExpires=Math.min(...plan.admitted.map(d=>accepted.get(d).payload.expiresAt));
    const epochs=new Map(s.epochs.map(x=>[x.reviewer+'@'+x.slot,x.epoch]));
    const fences=plan.holds.map(x=>({...x,epoch:(epochs.get(x.reviewer+'@'+x.slot)||0)+1}));
    const leaseToken=hash({operationId:r.operationId,fences,calendarBefore:s.calendarRevision});
    const payload={kind:'RESERVED',receiptKeyId:this.receiptKey.keyId,receiptSnapshotVersion:this.receiptKey.snapshotVersion,operationId:r.operationId,reservationId:r.operationId,requestHash,
      caseId:r.caseId,revision:r.revision,evidenceHash:r.evidenceHash,
      calendarBefore:s.calendarRevision,calendarAfter:s.calendarRevision+1,
      approvalExpires,leaseExpires,leaseToken,fences,elapsedThrough:s.elapsedThrough,previousEventHash:s.lastHash,
      conflictHash:conflictHash(s),planningDeadlineMs:deadlineMs,approvalHashes:plan.admitted.map(d=>approvalDigest(accepted.get(d))),
      approvalKeys:plan.admitted.map(d=>approvalKey(accepted.get(d))),policyVersion:POLICY,rosterHash:hash(c.reviewers),
      reviewers:plan.admitted.map(d=>accepted.get(d).payload.reviewerId),
      admitted:plan.admitted,held:plan.held,branches:plan.branches,holds:plan.holds,
      effectiveInputHash:hash(effective),scope:SCOPE};
    if(new Set(payload.approvalKeys).size!==payload.approvalKeys.length)return {status:'DUPLICATE_APPROVAL_NONCE'};
    return this.finish(await this.call('reserve',[r.operationId,requestHash,r.caseId,r.revision,
      r.evidenceHash,r.expectedCalendar,approvalExpires,leaseExpires,json(plan.holds),json(payload),hash(payload)]),
      r.operationId,requestHash);
  }
  async transition(r) {
    this.validateRequest(r,['operationId','caseId','reservationId','expectedCalendar','kind','newCase','throughSlot','observation','leaseToken','fences']);
    if(!Number.isInteger(r.throughSlot)||r.throughSlot<-1||r.throughSlot>7||typeof r.reservationId!=='string'||!ID.test(r.reservationId)||!terminal.has(r.kind)) throw TypeError('Invalid transition');
    const requestHash=hash(r),old=await this.prior(r.operationId,requestHash);
    if(old)return old;
    const s=await this.snapshot(r.caseId), res=s.reservation;
    // A concurrent identical operation can commit between the initial
    // prior lookup and this snapshot. Re-read the immutable operation
    // record before returning a stale conflict; do not re-execute it.
    if(s.calendarRevision!==r.expectedCalendar) {
      return await this.prior(r.operationId,requestHash)||{status:'STALE_CALENDAR'};
    }
    if(!res||res.reservation_id!==r.reservationId)return {status:'NOT_ACTIVE'};
    if(r.throughSlot<s.elapsedThrough)return {status:'INVALID_TIME_ADVANCE'};
    if(r.leaseToken!==res.lease_token)return {status:'STALE_FENCE'};
    const frozen=s.reservedReceipt;
    if(!frozen)return {status:'RESERVATION_RECEIPT_PENDING'};
    if(!verifyEnvelope('receipt',frozen,this.receiptKey.keyId,this.receiptKey.publicKey)||
      frozen.payload.kind!=='RESERVED'||frozen.payload.reservationId!==r.reservationId||
      frozen.payload.evidenceHash!==res.evidence_hash) throw Error('Invalid frozen reservation receipt');
    if(canonical(r.fences)!==canonical(frozen.payload.fences))return {status:'STALE_FENCE'};
    if(['DONE','EXECUTING'].includes(r.kind)&&res.lease_expires<=s.now)return {status:'LEASE_EXPIRED'};
    if(r.kind==='DONE'&&res.state!=='EXECUTING')return {status:'NOT_EXECUTING'};
    if(r.kind==='DONE'&&!s.claimReceipt)return {status:'CLAIM_RECEIPT_PENDING'};
    if(r.kind==='DONE'&&!verifyEnvelope('receipt',s.claimReceipt,this.receiptKey.keyId,this.receiptKey.publicKey))throw Error('Invalid claim receipt');
    if(r.kind==='DONE') {
      const observed=r.observation, branch=observed&&frozen.payload.branches[observed.world];
      if(!branch||Object.keys(observed).sort().join()!=='actions,world'||
        canonical(branch)!==canonical(observed.actions)||branch.some(a=>a.slot>r.throughSlot)) {
        return {status:'UNVERIFIED_SYNTHETIC_COMPLETION'};
      }
    } else if(r.observation!==null) throw TypeError('Unexpected completion observation');
    const spent=r.kind==='EXECUTING'?[]:frozen.payload.holds.filter(x=>x.slot<=r.throughSlot);
    const released=r.kind==='EXECUTING'?[]:frozen.payload.holds.filter(x=>x.slot>r.throughSlot);
    let newCase=null,newEvidenceHash=null;
    if(r.kind==='SUPERSEDED') {
      newCase=validate(r.newCase);
      if(newCase.caseId!==res.case_id||newCase.revision!==res.revision+1)throw TypeError('Wrong superseding revision');
      newEvidenceHash=hash(newCase);
    } else if(r.newCase!==null) throw TypeError('Unexpected replacement evidence');
    const payload={kind:r.kind,receiptKeyId:this.receiptKey.keyId,receiptSnapshotVersion:this.receiptKey.snapshotVersion,operationId:r.operationId,reservationId:r.reservationId,requestHash,
      caseId:res.case_id,revision:res.revision,evidenceHash:res.evidence_hash,
      calendarBefore:s.calendarRevision,calendarAfter:s.calendarRevision+1,newEvidenceHash,
      elapsedThrough:r.throughSlot,previousEventHash:s.lastHash,leaseToken:r.leaseToken,fences:r.fences,spent,released,
      observation:r.observation,observedActionsHash:r.observation?hash(r.observation.actions):null,
      scope:SCOPE,disposition:'Synthetic reservation lifecycle; no external work completion asserted'};
    return this.finish(await this.call('transition',[r.operationId,requestHash,r.reservationId,
      r.expectedCalendar,r.kind,json(newCase),newEvidenceHash,r.throughSlot,r.leaseToken,json(r.fences),json(payload),hash(payload)]),
      r.operationId,requestHash);
  }
}
