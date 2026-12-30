import {solve,verify,hash} from './solver.mjs';
import {verifyHostedFixture} from './verify-webcrypto.mjs';
import {trustedCuratedKey} from './curated-key.mjs';
const whitelist=Object.freeze(['multi-review','reviewer-absent','capacity-conflict']);
const allowedOrigins=new Set(['https://manazafzal.com.au','https://www.manazafzal.com.au']);
const scope='Curated synthetic reviewer scheduling; read-only server compute; no real approval or external action';
export function createHandler({supabaseUrl,anonKey,fetcher=fetch}) {
 return async function handle(req) {
  const origin=req.headers.get('origin');
  const headers={'content-type':'application/json; charset=utf-8','cache-control':'no-store',
   'x-content-type-options':'nosniff','vary':'Origin'};
  if(origin&&allowedOrigins.has(origin))headers['access-control-allow-origin']=origin;
  const json=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(origin&&!allowedOrigins.has(origin))return json(403,{status:'ORIGIN_NOT_ALLOWED'});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,
    'access-control-allow-methods':'GET, OPTIONS','access-control-allow-headers':'content-type'}});
  if(req.method!=='GET')return new Response(JSON.stringify({status:'READ_ONLY'}),{
    status:405,headers:{...headers,allow:'GET, OPTIONS'}});
  const u=new URL(req.url);
  if([...u.searchParams.keys()].some(x=>x!=='fixture')||u.searchParams.getAll('fixture').length>1)
   return json(400,{status:'INVALID_QUERY'});
  const fixture=u.searchParams.get('fixture');
  if(fixture!==null&&!whitelist.includes(fixture))return json(404,{status:'UNKNOWN_FIXTURE'});
  if(typeof supabaseUrl!=='string'||typeof anonKey!=='string'||!anonKey)return json(503,{status:'DATABASE_NOT_CONFIGURED'});
  let row;
  try {
    const db=new URL('/rest/v1/rpc/proofweave_v3_public_case',supabaseUrl);
    const dbHeaders={'content-type':'application/json',apikey:anonKey};
    if(anonKey.split('.').length===3)dbHeaders.authorization='Bearer '+anonKey;
    const resp=await fetcher(db,{method:'POST',headers:dbHeaders,body:JSON.stringify({p_fixture:fixture}),
      signal:AbortSignal.timeout(5000)});
    if(!resp.ok)return json(503,{status:'DATABASE_UNAVAILABLE'});
    const raw=await resp.text();if(raw.length>240000)return json(503,{status:'EVIDENCE_BOUND_EXCEEDED'});
    row=JSON.parse(raw);
  }catch{return json(503,{status:'DATABASE_UNAVAILABLE'})}
  if(fixture===null) {
    if(!row||!Array.isArray(row.fixtures)||row.fixtures.length!==whitelist.length||
      new Set(row.fixtures).size!==whitelist.length||row.fixtures.some(x=>!whitelist.includes(x)))
     return json(503,{status:'CURATED_REGISTRY_MISMATCH'});
    return json(200,{status:'READY',scope,fixtures:row.fixtures,publicKey:trustedCuratedKey});
  }
  try{
    const {receipt,receiptHash}=row||{};
    const now=Math.floor(Date.now()/1000);
    const fixtureIdMatches=row.fixtureId===fixture;
    const receiptHashMatches=hash(receipt)===receiptHash;
    const receiptVerification=await verifyHostedFixture(receipt,trustedCuratedKey,now);
    if(!fixtureIdMatches||!receiptHashMatches||!receiptVerification.verified)
      return json(503,{status:'STORED_SIGNATURE_OR_HASH_MISMATCH',diagnostic:{
        fixtureIdMatches,receiptHashMatches,signatureStatus:receiptVerification.status,serverClockEpoch:now
      }});
    const p=receipt.payload;
    if(p.fixtureId!==fixture||p.case.caseId!==fixture||hash(p.case)!==p.caseHash||hash(p.result)!==p.resultHash||
      !verify(p.case,p.result).ok)return json(503,{status:'STORED_EVIDENCE_MISMATCH'});
    const start=performance.now(),result=solve(p.case,1250000,750);
    if(!result.branches)return json(503,{status:'SERVER_COMPUTE_WITHHELD',reason:result.reason});
    const resultHash=hash(result);
    if(!verify(p.case,result).ok||resultHash!==p.resultHash)return json(503,{status:'SERVER_RESULT_MISMATCH'});
    return json(200,{status:'VERIFIED_SERVER_COMPUTE',scope,fixture,
      database:'Supabase PostgreSQL curated read-only RPC',caseHash:p.caseHash,storedResultHash:p.resultHash,
      computedResultHash:resultHash,receiptHash,match:true,computeMs:Math.round((performance.now()-start)*1000)/1000,
      storedReceipt:receipt,publicKey:trustedCuratedKey,serverResult:result,
      signedEvidenceHashes:p.evidenceHashes});
  }catch{return json(503,{status:'EVIDENCE_VERIFICATION_FAILED'})}
 };
}
