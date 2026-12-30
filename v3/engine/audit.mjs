import {canonical,hash} from './solver.mjs';
import {verifyEnvelope} from './signatures.mjs';
const key=x=>x.reviewer+'@'+x.slot;
const order=(a,b)=>a.slot-b.slot||(a.reviewer<b.reviewer?-1:a.reviewer>b.reviewer?1:0);
export function verifyHistory(rows,projection,keyId,publicKey) {
  let sequence=0,last='0'.repeat(64),elapsed=-1;
  const active=new Map(),terminal=new Map(),used=new Map(),spent=new Map(),reserved=new Map(),heads=new Map(),epochs=new Map(),executing=new Set();
  const errors=[];
  projection={...projection,active:projection.active.map(x=>({...x,epoch:Number(x.epoch)})),
    spent:projection.spent.map(x=>({...x,epoch:Number(x.epoch)})),epochs:projection.epochs.map(x=>({...x,epoch:Number(x.epoch)}))};
  const reject=s=>errors.push(s);
  for(const row of rows) {
    const p=row?.document,e=row?.receipt,next=sequence+1;
    if(!p||typeof p!=='object') return {ok:false,errors:['Malformed receipt']};
    if(!verifyEnvelope('receipt',e,keyId,publicKey)||canonical(e.payload)!==canonical(p)||hash(p)!==row.event_hash)return {ok:false,errors:['Receipt signature/hash mismatch']};
    if(Number(row.sequence)!==next||p.calendarBefore!==sequence||p.calendarAfter!==next||
      p.previousEventHash!==last||p.kind!==row.kind||p.operationId!==row.operation_id||
      p.requestHash!==row.request_hash||p.reservationId!==row.reservation_id)reject('Event chain mismatch');
    if(p.kind==='RESERVED') {
      if(reserved.has(p.reservationId)||p.elapsedThrough!==elapsed)reject('Invalid reservation lineage');
      for(const a of p.approvalKeys) {if(used.has(a))reject('Approval nonce reuse');used.set(a,p.reservationId);}
      for(const a of p.holds) {
        if(active.has(key(a))||spent.has(key(a))||a.slot<=elapsed)reject('Duplicate/elapsed capacity');
        const fence=p.fences.find(x=>key(x)===key(a));
        if(!fence||fence.epoch!==(epochs.get(key(a))?.epoch||0)+1)reject('Fence epoch mismatch');
        epochs.set(key(a),fence);
        active.set(key(a),{...fence,reservation_id:p.reservationId});
      }
      reserved.set(p.reservationId,p);
      heads.set(p.caseId,{revision:p.revision,evidence_hash:p.evidenceHash});
    } else if(p.kind==='EXECUTING') {
      const original=reserved.get(p.reservationId);
      if(!original||terminal.has(p.reservationId)||executing.has(p.reservationId)||
        p.elapsedThrough!==elapsed||canonical(p.fences)!==canonical(original.fences)||
        p.leaseToken!==original.leaseToken||p.spent.length||p.released.length)reject('Invalid executing claim');
      executing.add(p.reservationId);
    } else {
      const original=reserved.get(p.reservationId);
      if(!original||terminal.has(p.reservationId)||p.elapsedThrough<elapsed)reject('Invalid terminal lineage');
      if(original) {
        const s=original.holds.filter(x=>x.slot<=p.elapsedThrough), r=original.holds.filter(x=>x.slot>p.elapsedThrough);
        if(canonical(s)!==canonical(p.spent)||canonical(r)!==canonical(p.released))reject('Slot projection mismatch');
        if(p.kind==='DONE' && (!executing.has(p.reservationId)||!p.observation||canonical(original.branches[p.observation.world])!==canonical(p.observation.actions)||
          p.observation.actions.some(a=>a.slot>p.elapsedThrough)||hash(p.observation.actions)!==p.observedActionsHash))reject('Unverified synthetic observation');
        for(const a of original.holds) active.delete(key(a));
        for(const a of s)spent.set(key(a),{...original.fences.find(x=>key(x)===key(a)),reservation_id:p.reservationId});
      }
      terminal.set(p.reservationId,p.kind);elapsed=p.elapsedThrough;
      if(p.kind==='SUPERSEDED')heads.set(p.caseId,{revision:p.revision+1,evidence_hash:p.newEvidenceHash});
    }
    sequence=next;last=row.event_hash;
  }
  if(sequence!==Number(projection.revision)||last!==projection.last_hash||elapsed!==projection.elapsed_through)reject('Calendar projection mismatch');
  if(canonical([...active.values()].sort(order))!==canonical([...projection.active].sort(order)))reject('Active slot projection mismatch');
  if(canonical([...epochs.values()].sort(order))!==canonical([...projection.epochs].sort(order)))reject('Fence epoch projection mismatch');
  if(canonical([...spent.values()].sort(order))!==canonical([...projection.spent].sort(order)))reject('Spent slot projection mismatch');
  const expectedReservations=[...reserved.values()].map(p=>({reservation_id:p.reservationId,state:terminal.get(p.reservationId)||(executing.has(p.reservationId)?'EXECUTING':'RESERVED'),
    case_id:p.caseId,revision:p.revision,evidence_hash:p.evidenceHash}));
  const actualReservations=projection.reservations.map(({reservation_id,state,case_id,revision,evidence_hash})=>({reservation_id,state,case_id,revision,evidence_hash}));
  const byID=(a,b)=>a.reservation_id<b.reservation_id?-1:a.reservation_id>b.reservation_id?1:0;
  if(canonical(expectedReservations.sort(byID))!==canonical(actualReservations.sort(byID)))reject('Reservation projection mismatch');
  const expectedConsumed=[...used].map(([approval_key,reservation_id])=>({approval_key,reservation_id}));
  const byKey=(a,b)=>a.approval_key<b.approval_key?-1:a.approval_key>b.approval_key?1:0;
  if(canonical(expectedConsumed.sort(byKey))!==canonical([...projection.consumed].sort(byKey)))reject('Consumed approval projection mismatch');
  for(const [caseId,h] of heads) {
    const actual=projection.heads.find(x=>x.case_id===caseId);
    if(!actual||actual.revision!==h.revision||actual.evidence_hash!==h.evidence_hash)reject('Evidence head projection mismatch');
  }
  return {ok:errors.length===0,events:sequence,active:active.size,spent:spent.size,
    reservations:reserved.size,consumed:used.size,errors:[...new Set(errors)]};
}
