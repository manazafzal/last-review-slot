import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {canonical,solve,verify} from '../engine/solver.mjs';
import {canonical as edgeCanonical,verify as edgeVerify} from '../supabase/functions/proofweave-v3/solver.mjs';
import {canonical as hostedCanonical,verify as hostedVerify} from '../hosted/portfolio-v3/modules/proof/solver.mjs';
import {createHandler as hostedHandler} from '../hosted/portfolio-v3/modules/proof/handler.mjs';
import {baseCase} from '../engine/fixtures.mjs';
import {createHandler} from '../supabase/functions/proofweave-v3/handler.mjs';

test('damaged exported plans return structured non-verification instead of throwing',()=>{
 const c=baseCase();const original=solve(c);
 for(const check of [verify,edgeVerify,hostedVerify]){
   for(const discard of [p=>p.branches.clear.push(null),p=>p.branches.late=[null],
     p=>delete p.holds,p=>p.holds=[null],p=>p.branches.clear.push({slot:null}),
     p=>p.branches.late.push({slot:2,draft:'a',kind:'CORRECT',reviewer:'alice',comment:'☀'})]){
     const plan=structuredClone(original);discard(plan);
     const result=check(c,plan);assert.equal(result.ok,false);assert.ok(result.errors.length);
   }
 }
});

test('unreadable database registry returns controlled 503 instead of rejecting HTTP handler',async()=>{
 for(const build of [createHandler,hostedHandler])for(const bad of ['révision','new\nline',{'label':'☀'},null]){
   const handler=build({supabaseUrl:'https://fixture.invalid',anonKey:'test-only',
     fetcher:async()=>new Response(JSON.stringify({fixtures:['multi-review','capacity-conflict',bad]}))});
   const response=await handler(new Request('https://fixture.invalid/api'));
   assert.equal(response.status,503);assert.equal((await response.json()).status,'CURATED_REGISTRY_MISMATCH');
 }
});

test('canonical dense array contract rejects a missing position with stray array properties',()=>{
 for(const encode of [canonical,edgeCanonical,hostedCanonical]){
  const row=Array(1);row.named='extra';
  assert.throws(()=>encode(row),TypeError);
  const hidden=[1];Object.defineProperty(hidden,'extra',{value:2});
  assert.throws(()=>encode(hidden),TypeError);
  assert.equal(encode([1,2]),'[1,2]');
 }
});

test('seven real-review-workload derived cases recover usable optimal admission within existing search budget',()=>{
 const cases=JSON.parse(readFileSync(new URL('./gerrit-regression-fixtures.json',import.meta.url)));
 assert.equal(cases.length,7);
 for(const row of cases){
   const verified=solve(row.input);
   assert.deepEqual(verified.admitted,row.expectedAdmitted,row.id);
   assert.ok(verify(row.input,verified).ok,row.id);
 }
});
