// Deployment injects the project's public anon JWT at __PUBLIC_ANON_KEY__ (not a private/service key).
import {trustedCuratedKey as pin} from './proof-key.mjs';
const $=id=>document.getElementById(id);
const selector=$('server-fixture'),button=$('server-run'),status=$('server-result'),detail=$('server-detail');
const bytes=x=>new Uint8Array(atob(x.replace(/-/g,'+').replace(/_/g,'/')).split('').map(c=>c.charCodeAt(0)));
const utf8=x=>new TextEncoder().encode(x);
const hex=x=>[...new Uint8Array(x)].map(n=>n.toString(16).padStart(2,'0')).join('');
function canon(x){
 if(x===null||typeof x==='boolean')return JSON.stringify(x);
 if(typeof x==='number'){if(!Number.isSafeInteger(x)||Object.is(x,-0))throw Error('Noncanonical number');return JSON.stringify(x)}
 if(typeof x==='string'){if(!/^[\x20-\x7e]*$/.test(x))throw Error('Noncanonical string');return JSON.stringify(x)}
 if(Array.isArray(x))return '['+x.map(canon).join(',')+']';
 if(x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype)
  return '{'+Object.keys(x).sort().map(k=>canon(k)+':'+canon(x[k])).join(',')+'}';
 throw Error('Unsupported value')
}
async function verify(d){
 const e=d.storedReceipt;
 if(d.status!=='VERIFIED_SERVER_COMPUTE'||d.match!==true||e.keyId!==pin.keyId||e.snapshotVersion!==pin.snapshotVersion||
    e.algorithm!=='Ed25519'||!Number.isSafeInteger(e.issuedAt)||e.issuedAt<pin.notBefore||e.issuedAt>=pin.notAfter||
    (pin.revokedAt!==null&&e.issuedAt>=pin.revokedAt)||e.issuedAt>Math.floor(Date.now()/1000)+5)throw Error('Untrusted fixture snapshot');
 const payload=bytes(e.payloadBytes),raw=new TextDecoder('utf-8',{fatal:true}).decode(payload);
 if(raw!==canon(JSON.parse(raw))||raw!==canon(e.payload))throw Error('Noncanonical fixture payload');
 const kp=bytes(pin.publicKey.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g,''));
 if(hex(await crypto.subtle.digest('SHA-256',kp))!==pin.publicKeyFingerprint)throw Error('Pinned key mismatch');
 const metadata={algorithm:e.algorithm,keyId:e.keyId,issuedAt:e.issuedAt,snapshotVersion:e.snapshotVersion};
 const prefix=utf8('proofweave-v3:fixture\n'+canon(metadata)+'\n'+payload.length+'\n');
 const message=new Uint8Array(prefix.length+payload.length);message.set(prefix);message.set(payload,prefix.length);
 const key=await crypto.subtle.importKey('spki',kp,{name:'Ed25519'},false,['verify']);
 if(!await crypto.subtle.verify('Ed25519',key,bytes(e.signature),message))throw Error('Signature mismatch');
 const hash=hex(await crypto.subtle.digest('SHA-256',utf8(canon(d.serverResult))));
 if(hash!==d.computedResultHash||hash!==e.payload.resultHash||hash!==d.storedResultHash)throw Error('Result hash mismatch');
 return true;
}
let latest=0;
selector.addEventListener('change',()=>{
 latest++;button.disabled=false;detail.textContent='';
 status.textContent='Case changed. Run server verification again.';
});
button.addEventListener('click',async()=>{
 const version=++latest,selected=selector.value;button.disabled=true;status.textContent='Contacting the live PostgreSQL staging service…';detail.textContent='';
 try{
 const r=await fetch('https://cqxtkeflcmydwdtkkjwh.supabase.co/functions/v1/portfolio-v3/proof?fixture='+encodeURIComponent(selected),{cache:'no-store',signal:AbortSignal.timeout(20000),headers:{apikey:"__PUBLIC_ANON_KEY__",Authorization:'Bearer '+"__PUBLIC_ANON_KEY__",Accept:'application/json'}});
 if(!r.ok)throw Error('Server returned '+r.status);
 const d=await r.json();if(version!==latest)return;
 if(d.fixture!==selected||d.storedReceipt?.payload?.fixtureId!==selected)throw Error('Selected case mismatch');
 await verify(d);if(version!==latest)return;
 const admitted=d.serverResult.admitted??[],held=d.serverResult.held??[];
 status.textContent='VERIFIED LIVE SERVER COMPUTE · '+admitted.length+'/'+(admitted.length+held.length)+' drafts staged · pinned Ed25519 fixture verified in this browser.';
 detail.textContent=JSON.stringify({fixture:d.fixture,computeMs:d.computeMs,caseHash:d.caseHash,resultHash:d.computedResultHash,admitted,held,branches:d.serverResult.branches,storedReceipt:d.storedReceipt},null,2);
 }catch(e){if(version===latest){status.textContent='WITHHELD — server or browser verification did not pass. '+e.message;detail.textContent='No result has been invented.'}}
 finally{if(version===latest)button.disabled=false}
});
