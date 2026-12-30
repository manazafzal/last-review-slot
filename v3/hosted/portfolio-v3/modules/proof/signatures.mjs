import {sign,verify,createPrivateKey,createPublicKey} from 'node:crypto';
import {canonical,hash} from './solver.mjs';
const safeKeyId=/^[A-Za-z0-9_-]{1,80}$/;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const purposes=new Set(['approval','receipt','fixture']);
function isEd25519(key,priv=false) {
  const k=key?.type ? key : (priv?createPrivateKey(key):createPublicKey(key));
  if(k.asymmetricKeyType!=='ed25519'||(priv?k.type!=='private':k.type!=='public'))throw TypeError('Expected Ed25519 key');
  return k;
}
// Purpose, length-checked metadata and exact payload bytes are signed. The
// restrictive canonical JSON grammar is deterministic and intentionally not general JCS.
function signedBytes(purpose,meta,payloadBytes) {
  if(!purposes.has(purpose))throw TypeError('Unknown signing purpose');
  const prefix=Buffer.from('proofweave-v3:'+purpose+'\n'+canonical(meta)+'\n'+String(payloadBytes.length)+'\n','ascii');
  return Buffer.concat([prefix,payloadBytes]);
}
const metadata=e=>({algorithm:e.algorithm,keyId:e.keyId,issuedAt:e.issuedAt,snapshotVersion:e.snapshotVersion});
export function signEnvelope(purpose,payload,keyId,privateKey,{issuedAt,snapshotVersion}) {
  if(!purposes.has(purpose)||!object(payload)||!safeKeyId.test(keyId)||
    !Number.isSafeInteger(issuedAt)||issuedAt<1||typeof snapshotVersion!=='string'||!safeKeyId.test(snapshotVersion))
    throw TypeError('Invalid signing contract');
  const payloadBytes=Buffer.from(canonical(payload),'utf8'),meta={algorithm:'Ed25519',keyId,issuedAt,snapshotVersion};
  const signature=sign(null,signedBytes(purpose,meta,payloadBytes),isEd25519(privateKey,true)).toString('base64url');
  return {...meta,payload:structuredClone(payload),payloadBytes:payloadBytes.toString('base64url'),signature};
}
// Raw boundary strictly compares exact canonical bytes; duplicate keys,
// reordered fields, whitespace, malformed UTF8, -0 and floats are refused.
export function parseCanonicalEnvelope(raw) {
  const bytes=typeof raw==='string'?Buffer.from(raw,'utf8'):Buffer.from(raw);
  if(bytes.length>131072)throw TypeError('Envelope exceeds byte bound');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const obj=JSON.parse(text);
  if(!object(obj)||canonical(obj)!==text)throw TypeError('Noncanonical envelope bytes');
  return obj;
}
export function verifyEnvelope(purpose,envelope,keyId,publicKey) {
  try {
    if(typeof envelope==='string'||Buffer.isBuffer(envelope)||envelope instanceof Uint8Array)envelope=parseCanonicalEnvelope(envelope);
    if(!object(envelope)||Object.keys(envelope).sort().join()!=='algorithm,issuedAt,keyId,payload,payloadBytes,signature,snapshotVersion'||
      envelope.algorithm!=='Ed25519'||envelope.keyId!==keyId||!object(envelope.payload)||
      !Number.isSafeInteger(envelope.issuedAt)||envelope.issuedAt<1||
      typeof envelope.snapshotVersion!=='string'||!safeKeyId.test(envelope.snapshotVersion)||
      typeof envelope.payloadBytes!=='string'||!/^[A-Za-z0-9_-]+$/.test(envelope.payloadBytes)||
      typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))return false;
    const bytes=Buffer.from(envelope.payloadBytes,'base64url');
    if(bytes.toString('base64url')!==envelope.payloadBytes||
      !bytes.equals(Buffer.from(canonical(envelope.payload),'utf8')))return false;
    const signature=Buffer.from(envelope.signature,'base64url');
    return verify(null,signedBytes(purpose,metadata(envelope),bytes),isEd25519(publicKey),signature);
  }catch{return false}
}
export function keyActive(record,epoch) {
  return Number.isSafeInteger(epoch)&&Number.isSafeInteger(record.notBefore)&&Number.isSafeInteger(record.notAfter)&&
    record.notAfter>record.notBefore&&epoch>=record.notBefore&&epoch<record.notAfter&&
    (record.revokedAt===null||Number.isSafeInteger(record.revokedAt)&&epoch<record.revokedAt);
}
// Trusted record is the archived key validity/revocation snapshot, not envelope-supplied key.
export function verifyHistoricalEnvelope(purpose,envelope,record,now) {
  if(!verifyEnvelope(purpose,envelope,record.keyId,record.publicKey))return {verified:false,status:'INVALID_SIGNATURE'};
  if(envelope.snapshotVersion!==record.snapshotVersion||!keyActive(record,envelope.issuedAt)||envelope.issuedAt>now+5)
    return {verified:false,status:'INVALID_AT_SIGNING'};
  return {verified:true,status:keyActive(record,now)?'VERIFIED_CURRENT':'VERIFIED_HISTORICAL_KEY'};
}
export const POLICY='proofweave-v3-policy-1';
export function approvalDigest(envelope){return hash(envelope)}
export function approvalKey(envelope){return hash({reviewerId:envelope.payload.reviewerId,keyId:envelope.keyId,nonce:envelope.payload.nonce})}
export function verifyApproval(approval,context,keys,now) {
  try {
    if(typeof approval==='string')approval=parseCanonicalEnvelope(approval);
    if(!object(approval)||!object(approval.payload))return false;
    const p=approval.payload,trust=keys.get(p.reviewerId);
    if(!trust||verifyHistoricalEnvelope('approval',approval,trust,now).status!=='VERIFIED_CURRENT')return false;
    if(Object.keys(p).sort().join()!=='calendarRevision,caseId,conflictHash,draft,evidenceHash,expiresAt,nonce,policyVersion,reviewerId,revision,rosterHash,scope'||
      p.scope!=='synthetic-review-authorization'||p.caseId!==context.caseId||
      p.revision!==context.revision||p.evidenceHash!==context.evidenceHash||p.policyVersion!==POLICY||
      p.rosterHash!==context.rosterHash||p.calendarRevision!==context.calendarRevision||p.conflictHash!==context.conflictHash||
      p.draft!==context.draft||!context.reviewers.includes(p.reviewerId)||!trust.drafts.includes(p.draft)||
      !Number.isSafeInteger(p.expiresAt)||p.expiresAt<=now||p.expiresAt>now+900||
      p.expiresAt>trust.notAfter||typeof p.nonce!=='string'||!/^[a-zA-Z0-9_-]{12,80}$/.test(p.nonce))return false;
    return true;
  } catch{return false}
}
