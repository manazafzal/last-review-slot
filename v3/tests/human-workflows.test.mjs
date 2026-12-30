import test from 'node:test';
import assert from 'node:assert/strict';
import {solve,verify} from '../engine/solver.mjs';
import {baseCase,multiCase} from '../engine/fixtures.mjs';
const scenarios=[
 ['normal review',c=>c,['a']],
 ['review authority pending',c=>{c.drafts[0].authority='HOLD';return c},[]],
 ['finance reviewer absent',c=>{c.reviewers[0].available=[];return c},[]],
 ['both early slots occupied',c=>{c.reserved=[{reviewer:'alice',slot:0},{reviewer:'alice',slot:1}];return c},[]],
 ['first early slot occupied',c=>{c.reserved=[{reviewer:'alice',slot:0}];return c},['a']],
 ['cannot perform correction before deadline',c=>{c.reviewers[0].available=[0,1,5];c.drafts[0].correctionBy=2;return c},[]],
 ['two corrections fit consecutive slots',c=>{c.worlds[1].corrections.a=2;c.reviewers[0].available=[0,2,3];return c},['a']],
 ['two corrections cannot fit one remaining slot',c=>{c.worlds[1].corrections.a=2;c.reviewers[0].available=[0,3];return c},[]],
 ['corrector for different discipline is available',c=>{c.drafts[0].correctionSkill='compliance';c.reviewers[0].available=[0];c.reviewers[1].available=[2];return c},['a']],
 ['corrector for different discipline is absent',c=>{c.drafts[0].correctionSkill='compliance';c.reviewers[1].available=[];return c},[]],
 ['only one review slot: prioritize high urgency draft',c=>{c.reviewers[0].available=[0];c.worlds=[{id:'clear',corrections:{}}];c.drafts.push({...c.drafts[0],id:'b',priority:8});return c},['b']],
 ['only one review slot: ties stable across reordered drafts',c=>{c.reviewers[0].available=[0];c.worlds=[{id:'clear',corrections:{}}];c.drafts.unshift({...c.drafts[0],id:'b'});return c},['a']],
];
for(const [name,change,expected] of scenarios)test(name,()=>{
  const c=change(baseCase());const r=solve(c);
  assert.deepEqual(r.admitted,expected);assert.equal(verify(c,r).ok,true);
});
test('old plan is rejected after a new evidence revision with unchanged scheduling constraints',()=>{
  const old=baseCase(); const p=solve(old); assert.equal(verify(old,p).ok,true);
  const revised={...old,revision:2};
  assert.equal(verify(revised,p).ok,false);
  assert.equal(verify(revised,solve(revised)).ok,true);
});
test('plan disposition and held list must accurately reflect verified admissions',()=>{
  const c=multiCase();c.drafts[1].authority='HOLD';const p=solve(c);
  assert.equal(verify(c,p).ok,true);
  for(const altered of [{...p,status:'ADMIT_ALL'},{...p,held:[]},{...p,inputHash:'0'.repeat(64)}]){
    assert.equal(verify(c,altered).ok,false);
  }
});
test('ordinary malformed input is rejected and a corrected retry remains usable',()=>{
 const c=baseCase();
 for(const bad of [
   {...c,reviewers:[]},{...c,drafts:[]},{...c,notice:0},{...c,revision:0},
   {...c,reserved:[{reviewer:'alice',slot:10}]},{...c,worlds:[{id:'bad',corrections:{a:3}}]},
 ])assert.throws(()=>solve(bad),TypeError);
 assert.deepEqual(solve(c).admitted,['a']);
});
