import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareTailCase,previewTailCapacity,TAIL_POLICY} from '../engine/tail-capacity.mjs';
import {baseCase} from '../engine/fixtures.mjs';
import {hash,solve,verify} from '../engine/solver.mjs';

const policy=maxCorrections=>({version:TAIL_POLICY,maxCorrections});
const specimen=()=>({...baseCase('tail-case'),worlds:[{id:'clear',corrections:{}}]});

test('tail-01 additional correction obligation reserved after reveal',()=>{
  const c=specimen(), original=hash(c);
  const p=previewTailCapacity(c,policy({a:2}));
  assert.equal(p.status,'ADMIT_ALL');
  assert.equal(hash(c),original);
  assert.equal(p.evidenceHash,hash(p.case));
  assert.notEqual(p.evidenceHash,original);
  assert.deepEqual(p.tailObligations,{a:2});
  const corrections=p.plan.branches[p.tailWorld].filter(x=>x.kind==='CORRECT');
  assert.equal(corrections.length,2);
  assert.ok(corrections.every(x=>x.slot>=c.notice&&
    p.plan.holds.some(y=>x.reviewer===y.reviewer&&x.slot===y.slot)));
  assert.ok(verify(p.case,p.plan).ok);
  console.log('TAIL_CASE tail-01 '+JSON.stringify({legacy:solve(c).holds,tail:p.plan.holds,
    evidenceHash:p.evidenceHash,obligations:p.tailObligations}));
});
test('tail-02 scarce capacity withholds draft despite feasible clear world',()=>{
  const c=specimen();
  c.reviewers[0].available=[0,2];c.reviewers[1].available=[];
  assert.equal(solve(c).status,'ADMIT_ALL');
  const p=previewTailCapacity(c,policy({a:2}));
  assert.equal(p.status,'HOLD');assert.deepEqual(p.admitted,[]);
  assert.ok(verify(p.case,p.plan).ok);
  console.log('TAIL_CASE tail-02 '+JSON.stringify({legacy:'ADMIT_ALL',tail:p.status,held:p.plan.held}));
});
test('tail-03 possible joint obligations reduce admission versus one-at-a-time worlds',()=>{
  const c=specimen();
  c.reviewers[0].available=[0,1,2];c.reviewers[1].available=[];
  c.drafts.push({...c.drafts[0],id:'b',priority:2});
  c.worlds=[{id:'clear',corrections:{}},{id:'a-change',corrections:{a:1}},
    {id:'b-change',corrections:{b:1}}];
  assert.equal(solve(c).status,'ADMIT_ALL');
  const p=previewTailCapacity(c,policy({a:1,b:1}));
  assert.equal(p.status,'PARTIAL');assert.deepEqual(p.admitted,['b']);
  assert.ok(verify(p.case,p.plan).ok);
  console.log('TAIL_CASE tail-03 '+JSON.stringify({legacy:'ADMIT_ALL',tail:p.status,admitted:p.admitted}));
});
test('tail-04 unknown bound never compiles or emits any plan',()=>{
  for(const maxima of [{},{a:null}]) {
    const p=previewTailCapacity(specimen(),policy(maxima));
    assert.deepEqual(p,{status:'COMPUTE_WITHHELD',reason:'TAIL_BOUND_UNKNOWN',case:null,admitted:[]});
  }
  assert.equal(previewTailCapacity(specimen(),null).reason,'TAIL_POLICY_REQUIRED');
  console.log('TAIL_CASE tail-04 '+JSON.stringify(previewTailCapacity(specimen(),policy({a:null}))));
});
test('tail-05 invalid contradictory or unsupported corrections fail closed',()=>{
  for(const value of [1.5,-1,'2'])assert.equal(prepareTailCase(specimen(),policy({a:value})).reason,'TAIL_BOUND_INVALID');
  assert.equal(prepareTailCase(specimen(),policy({a:3})).reason,'TAIL_BOUND_OUTSIDE_SOLVER');
  assert.equal(prepareTailCase(baseCase(),policy({a:0})).reason,'TAIL_BOUND_CONTRADICTS_DECLARED_WORLD');
  console.log('TAIL_CASE tail-05 '+JSON.stringify({outOfBounds:prepareTailCase(specimen(),policy({a:3})).reason,
    contradiction:prepareTailCase(baseCase(),policy({a:0})).reason}));
});
test('tail-06 world cap respects existing joint bound rather than dropping scenarios',()=>{
  const c=specimen(); c.worlds=Array.from({length:8},(_,i)=>({id:'w'+i,corrections:{}}));
  assert.equal(prepareTailCase(c,policy({a:2})).reason,'TAIL_WORLD_OUTSIDE_SOLVER');
  c.worlds[7].corrections={a:2};
  const p=prepareTailCase(c,policy({a:2}));
  assert.equal(p.tailWorld,'w7');assert.equal(p.case.worlds.length,8);
  assert.equal(hash(p.case),hash(c));
  console.log('TAIL_CASE tail-06 '+JSON.stringify({worlds:p.case.worlds.length,reused:p.tailWorld}));
});
test('tail-07 wall timeout and node exhaustion never pass as capacity HOLD',()=>{
  for(const [limit,ms,reason] of [[1,2000,'SEARCH_BUDGET'],[1250000,0,'TIME_BUDGET']]){
    assert.deepEqual(previewTailCapacity(specimen(),policy({a:2}),limit,ms),
      {status:'COMPUTE_WITHHELD',reason,case:null,admitted:[]});
  }
  console.log('TAIL_CASE tail-07 '+JSON.stringify(previewTailCapacity(specimen(),policy({a:2}),1,2000)));
});
