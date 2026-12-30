import {canonical} from './solver.mjs';
const enc=new TextEncoder();
const decode64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const encode64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const hex=bytes=>[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
const keyActive=(r,t)=>Number.isSafeInteger(t)&&Number.isSafeInteger(r.notBefore)&&Number.isSafeInteger(r.notAfter)&&
  r.notAfter>r.notBefore&&t>=r.notBefore&&t<r.notAfter&&
  (r.revokedAt===null||Number.isSafeInteger(r.revokedAt)&&t<r.revokedAt);
export async function verifyHostedFixture(e,record,now) {
 try {
  if(!e||typeof e!=='object'||Object.keys(e).sort().join()!=='algorithm,issuedAt,keyId,payload,payloadBytes,signature,snapshotVersion'||
    e.algorithm!=='Ed25519'||e.keyId!==record.keyId||!Number.isSafeInteger(e.issuedAt)||
    typeof e.payloadBytes!=='string'||!/^[A-Za-z0-9_-]+$/.test(e.payloadBytes)||
    typeof e.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(e.signature))return {verified:false,status:'INVALID_ENVELOPE'};
  const b=decode64(e.payloadBytes);
  if(b.length>131072||encode64(b)!==e.payloadBytes)return {verified:false,status:'INVALID_BYTES'};
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(b);
  if(raw!==canonical(JSON.parse(raw))||raw!==canonical(e.payload))return {verified:false,status:'INVALID_BYTES'};
  if(e.snapshotVersion!==record.snapshotVersion||!keyActive(record,e.issuedAt)||e.issuedAt>now+5)
    return {verified:false,status:'INVALID_AT_SIGNING'};
  const der=decode64(record.publicKey.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g,''));
  if(hex(await crypto.subtle.digest('SHA-256',der))!==record.publicKeyFingerprint)
    return {verified:false,status:'KEY_PIN_MISMATCH'};
  const key=await crypto.subtle.importKey('spki',der,{name:'Ed25519'},false,['verify']);
  const meta={algorithm:e.algorithm,keyId:e.keyId,issuedAt:e.issuedAt,snapshotVersion:e.snapshotVersion};
  const prefix=enc.encode('proofweave-v3:fixture\n'+canonical(meta)+'\n'+String(b.length)+'\n');
  const signed=new Uint8Array(prefix.length+b.length);signed.set(prefix);signed.set(b,prefix.length);
  const sig=decode64(e.signature);
  if(encode64(sig)!==e.signature||!await crypto.subtle.verify('Ed25519',key,sig,signed))
    return {verified:false,status:'INVALID_SIGNATURE'};
  return {verified:true,status:keyActive(record,now)?'VERIFIED_CURRENT':'VERIFIED_HISTORICAL_KEY'};
 }catch{return {verified:false,status:'CRYPTO_OR_ENCODING_UNAVAILABLE'}}
}
