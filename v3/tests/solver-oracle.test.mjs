import test from 'node:test';
import assert from 'node:assert/strict';
import {solve,verify,canonical} from '../engine/solver.mjs';
import {multiCase} from '../engine/fixtures.mjs';
const byId=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;

// Independent enumerator: assigns obligations rather than walking chronological
// cells. Each world's complete assignments yield a set of legal pre-reveal
// prefixes. The intersection across worlds characterizes non-anticipation.
function prefixes(c,ds,world) {
  const cells=c.reviewers.flatMap(r=>r.available.map(slot=>({r:r.id,slot,skills:r.skills})))
    .filter(p=>!c.reserved.some(r=>r.reviewer===p.r&&r.slot===p.slot));
  const obligations=ds.flatMap(d=>[{draft:d,kind:'base'},...Array.from({length:world.corrections[d.id]||0},
    ()=>({draft:d,kind:'repair'}))]);
  const busy=new Set(),base=new Map(),starts=[],out=new Set();
  function visit(i) {
    if(i===obligations.length) {
      out.add(starts.map(a=>a.join(':')).sort().join('|'));return;
    }
    const {draft:d,kind}=obligations[i];
    for(const p of cells) {
      const k=p.r+'@'+p.slot;
      if(busy.has(k))continue;
      if(kind==='base') {
        if(!p.skills.includes(d.skill)||p.slot>d.reviewBy)continue;
      } else if(!p.skills.includes(d.correctionSkill)||p.slot<c.notice||p.slot<=base.get(d.id)||
        p.slot>d.correctionBy)continue;
      busy.add(k);
      if(kind==='base')base.set(d.id,p.slot);
      const common=p.slot<c.notice;
      if(common)starts.push([d.id,p.r,p.slot]);
      visit(i+1);
      if(common)starts.pop();
      if(kind==='base')base.delete(d.id);
      busy.delete(k);
    }
  }
  visit(0);
  return out;
}
function oracle(c) {
  const ds=c.drafts.filter(d=>d.authority==='ALLOW').sort(byId);
  const combos=Array.from({length:1<<ds.length},(_,mask)=>ds.filter((_,i)=>(mask>>i)&1));
  combos.sort((a,b)=>b.length-a.length||b.reduce((sum,x)=>sum+x.priority,0)-a.reduce((sum,x)=>sum+x.priority,0)||
    (a.map(x=>x.id).join(',')<b.map(x=>x.id).join(',')?-1:1));
  for(const d of combos) {
    let possible=null;
    for(const w of c.worlds) {
      const p=prefixes(c,d,w);
      possible=possible===null?p:new Set([...possible].filter(x=>p.has(x)));
      if(!possible.size)break;
    }
    if(possible?.size)return d.map(x=>x.id);
  }
  throw Error('Empty subset must be feasible');
}
function randomCases(seed,n) {
  let state=seed>>>0;
  const choice=k=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state%k};
  return Array.from({length:n},(_,i)=>{
    const horizon=3+choice(2),notice=1+choice(horizon-1);
    const rs=1+choice(2),ds=1+choice(2),skills=['f','c'];
    const reviewers=Array.from({length:rs},(_,r)=>({id:'r'+r,
      skills:choice(3)===0?skills:[skills[choice(2)]],
      available:Array.from({length:horizon},(_,s)=>s).filter(()=>choice(5)!==0)}));
    const drafts=Array.from({length:ds},(_,d)=>({id:'d'+d,skill:skills[choice(2)],correctionSkill:skills[choice(2)],
      reviewBy:choice(horizon),correctionBy:notice+choice(horizon-notice),priority:1+choice(3),
      authority:choice(5)===0?'HOLD':'ALLOW'}));
    const corrections=Object.fromEntries(drafts.filter(()=>choice(2)===0).map(d=>[d.id,1]));
    return {caseId:'seed-'+i,revision:1,horizon,notice,reviewers,drafts,
      worlds:[{id:'clear',corrections:{}},{id:'change',corrections}],reserved:[]};
  });
}
test('1000 seeded finite cases matched independently enumerated exact robust subset',()=>{
  const seed=0x50574;let checked=0,admitted=0,maxNodes=0;
  for(const c of randomCases(seed,1000)) {
    const r=solve(c);
    assert.ok(r.branches,'Solver withheld unexpectedly on '+c.caseId);
    assert.deepEqual(r.admitted,oracle(c),'Seed '+seed+' '+canonical(c));
    assert.ok(verify(c,r).ok);
    checked++;admitted+=r.admitted.length;maxNodes=Math.max(maxNodes,r.nodes);
  }
  console.log('ORACLE_EVIDENCE '+JSON.stringify({seed,checked,admitted,maxNodes,scope:'Bounded synthetic cases; exact independent enumeration'}));
});
test('multi-reviewer independent exact oracle and tamper/absence controls',()=>{
  const c=multiCase(),r=solve(c);
  assert.deepEqual(r.admitted,oracle(c));assert.ok(verify(c,r).ok);
  const tamper=structuredClone(r);
  if(tamper.branches.clear.length)tamper.branches.clear[0].reviewer='nobody';
  assert.equal(verify(c,tamper).ok,false);
  const absent={...c,reviewers:c.reviewers.map(x=>x.id==='bob'?{...x,available:[]}:x)};
  assert.deepEqual(solve(absent).admitted,oracle(absent));
  assert.equal(solve(c,1,0).reason,'SEARCH_BUDGET');
  for(const change of [{caseId:123},{horizon:3.1},{worlds:[]},{reviewers:[]}])assert.throws(()=>solve({...c,...change}));
  console.log('MULTI_EVIDENCE '+JSON.stringify({admitted:r.admitted,absent:solve(absent).admitted,branches:Object.keys(r.branches)}));
});
