import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHandler} from '../supabase/functions/proofweave-v3/handler.mjs';
const data=JSON.parse(readFileSync(new URL('../evidence/curated-fixtures.json',import.meta.url)));
const fakeFetch=async(_url,opts)=>{
 const id=JSON.parse(opts.body).p_fixture;
 return new Response(JSON.stringify(id===null?{fixtures:data.rows.map(x=>x.fixtureId)}:data.rows.find(x=>x.fixtureId===id)));
};
const make=(fetcher=fakeFetch)=>createHandler({supabaseUrl:'https://fixture.invalid',anonKey:'test-only',fetcher});
const address='https://api.invalid/functions/v1/proofweave-v3';
test('fixed read-only curated API recomputes exact stored fixture hashes and rejects malformed inputs',async()=>{
 const h=make();
 const list=await h(new Request(address));assert.equal(list.status,200);assert.equal((await list.json()).fixtures.length,3);
 for(const row of data.rows) {
   const res=await h(new Request(address+'?fixture='+row.fixtureId));assert.equal(res.status,200);
   const result=await res.json();assert.equal(result.status,'VERIFIED_SERVER_COMPUTE');
   assert.equal(result.match,true);assert.equal(result.computedResultHash,result.storedResultHash);
   assert.deepEqual(result.serverResult.admitted,row.receipt.payload.result.admitted);
   console.log('API_EVIDENCE '+JSON.stringify({fixture:result.fixture,admitted:result.serverResult.admitted,
     match:result.match,caseHash:result.caseHash,receiptHash:result.receiptHash,computeMs:result.computeMs}));
 }
 assert.equal((await h(new Request(address+'?fixture=bad'))).status,404);
 assert.equal((await h(new Request(address+'?fixture=multi-review&arbitrary=x'))).status,400);
 assert.equal((await h(new Request(address,{method:'POST'}))).status,405);
 assert.equal((await h(new Request(address,{headers:{origin:'https://untrusted.invalid'}}))).status,403);
 assert.equal((await make(async()=>new Response('',{status:500}))(new Request(address))).status,503);
 const corrupted=structuredClone(data.rows[0]);corrupted.receipt.payload.result.admitted=[];
 assert.equal((await make(async()=>new Response(JSON.stringify(corrupted)))(new Request(address+'?fixture='+corrupted.fixtureId))).status,503);
});
