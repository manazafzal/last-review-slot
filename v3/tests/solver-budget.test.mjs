import test from 'node:test';
import assert from 'node:assert/strict';
import {solve,verify} from '../engine/solver.mjs';
import {multiCase} from '../engine/fixtures.mjs';

test('same case and node budget produce identical exhausted or complete decision',()=>{
  const c=multiCase();
  const exhausted=solve(c,1,2000);
  assert.deepEqual(exhausted,{status:'COMPUTE_WITHHELD',reason:'SEARCH_BUDGET',admitted:[],
    scope:'Synthetic reviewer capacity; no real decisions or external actions'});
  for(let n=0;n<10;n++)assert.deepEqual(solve(c,1,2000),exhausted);
  const plan=solve(c);
  assert.ok(verify(c,plan).ok);
  for(let n=0;n<10;n++)assert.deepEqual(solve(c),plan);
});
test('zero wall-clock budget withholds computation, never fabricates capacity HOLD',()=>{
  const c=multiCase();
  const result=solve(c,1250000,0);
  assert.equal(result.status,'COMPUTE_WITHHELD');
  assert.equal(result.reason,'TIME_BUDGET');
  assert.deepEqual(result.admitted,[]);
  assert.equal(verify(c,result).ok,false);
  assert.ok(verify(c,solve(c)).ok);
});
test('actual no-authority capacity HOLD retains a complete verified plan',()=>{
  const c=multiCase(); c.drafts.forEach(d=>d.authority='HOLD');
  const result=solve(c);
  assert.equal(result.status,'HOLD');assert.deepEqual(result.admitted,[]);
  assert.ok(verify(c,result).ok);
});
