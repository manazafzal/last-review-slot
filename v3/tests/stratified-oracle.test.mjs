import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {solve,verify,canonical,hash} from '../engine/solver.mjs';

const SEED=329076;
function cases(){
  let state=SEED;
  const draw=n=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return (state>>>8)%n};
  const all=[];
  for(let R=1;R<=3;R++)for(let D=1;D<=4;D++)for(let h=2;h<=8;h++)for(let w=1;w<=8;w++){
    const notice=1+draw(h-1), skills=['f','c'];
    const reviewers=Array.from({length:R},(_,i)=>({
      id:'r'+i,skills:w===8?['f','c']:draw(3)===0?skills:[skills[draw(2)]],
      // Bounded sparse cells keep the exhaustive independent oracle finite.
      available:Array.from({length:h},(_,j)=>j).filter(()=>draw(3)===0).slice(0,3)
    }));
    const drafts=Array.from({length:D},(_,i)=>({
      id:'d'+i,skill:skills[draw(2)],correctionSkill:skills[draw(2)],
      reviewBy:draw(h),correctionBy:notice+draw(h-notice),priority:1+draw(3),
      authority:draw(6)===0?'HOLD':'ALLOW'
    }));
    // Explicitly include all world counts; equivalent possible worlds remain
    // separate named scenarios when the bounded draft count limits combinations.
    const worlds=Array.from({length:w},(_,i)=>({
      id:'w'+i,corrections:Object.fromEntries(drafts.filter(()=>draw(3)===0).map(d=>[d.id,1+draw(2)]))
    }));
    const cells=reviewers.flatMap(r=>r.available.map(slot=>({reviewer:r.id,slot})));
    const reserved=cells.length&&draw(3)===0?[cells[draw(cells.length)]]:[];
    all.push({caseId:'s-'+R+'-'+D+'-'+h+'-'+w,revision:1,horizon:h,notice,reviewers,drafts,worlds,reserved});
  }
  return all;
}
// Independent obligation-bundle enumerator: Cartesian product of feasible
// per-draft review/correction bundles and intersection of prefixes. No solver calls.
function prefixes(c,selected,w){
  const cells=c.reviewers.flatMap(r=>r.available.map(t=>({r:r.id,t,skills:r.skills})))
    .filter(x=>!c.reserved.some(y=>y.reviewer===x.r&&y.slot===x.t));
  const id=x=>x.r+'@'+x.t;
  const bundles=selected.map(d=>cells.filter(x=>x.t<=d.reviewBy&&x.skills.includes(d.skill))
    .flatMap(base=>{
      const n=w.corrections[d.id]||0;
      const repairs=cells.filter(x=>x.t>=c.notice&&x.t>base.t&&x.t<=d.correctionBy&&x.skills.includes(d.correctionSkill));
      if(n===0)return [[base]];
      if(n===1)return repairs.map(x=>[base,x]);
      return repairs.flatMap((x,i)=>repairs.slice(i+1).map(y=>[base,x,y]));
    }));
  const result=new Set();
  function visit(i,used,prefix){
    if(i===selected.length){result.add(prefix.join('|'));return;}
    for(const b of bundles[i]){
      const keys=b.map(id);
      if(keys.some(x=>used.has(x)))continue;
      visit(i+1,new Set([...used,...keys]),b[0].t<c.notice?[...prefix,selected[i].id+':'+id(b[0])]:prefix);
    }
  }
  visit(0,new Set(),[]);
  return result;
}
function oracle(c){
  const eligible=c.drafts.filter(d=>d.authority==='ALLOW').sort((a,b)=>a.id.localeCompare(b.id));
  const options=Array.from({length:2**eligible.length},(_,i)=>eligible.filter((_,j)=>i&(1<<j)));
  const pr=d=>d.reduce((s,x)=>s+x.priority,0);
  options.sort((a,b)=>b.length-a.length||pr(b)-pr(a)||a.map(d=>d.id).join().localeCompare(b.map(d=>d.id).join()));
  for(const ds of options){
    let p=null;
    for(const w of c.worlds){
      const next=prefixes(c,ds,w);
      p=p===null?next:new Set([...p].filter(x=>next.has(x)));
      if(!p.size)break;
    }
    if(p?.size)return ds.map(d=>d.id);
  }
  throw Error('Empty subset must be feasible');
}
function independentlyValidate(c,r){
  const free=new Map(c.reviewers.flatMap(x=>x.available.map(s=>[x.id+'@'+s,x.skills])));
  const occupied=new Set(c.reserved.map(x=>x.reviewer+'@'+x.slot));
  const union=new Set(), prefixes=[];
  assert.equal(new Set(r.admitted).size,r.admitted.length);
  for(const w of c.worlds){
    const events=r.branches[w.id], used=new Set();
    const order=[...events].sort((a,b)=>a.slot-b.slot||a.reviewer.localeCompare(b.reviewer));
    assert.deepEqual(events,order);
    prefixes.push(canonical(events.filter(x=>x.slot<c.notice)));
    for(const a of events){
      const cell=a.reviewer+'@'+a.slot;
      assert.ok(free.has(cell)&&!occupied.has(cell)&&!used.has(cell));
      used.add(cell);union.add(cell);
      assert.ok(r.admitted.includes(a.draft));
    }
    for(const id of r.admitted){
      const d=c.drafts.find(x=>x.id===id);
      assert.equal(d.authority,'ALLOW');
      const review=events.filter(x=>x.draft===id&&x.kind==='REVIEW');
      const repairs=events.filter(x=>x.draft===id&&x.kind==='CORRECT');
      assert.equal(review.length,1);assert.equal(repairs.length,w.corrections[id]||0);
      assert.ok(review[0].slot<=d.reviewBy&&free.get(review[0].reviewer+'@'+review[0].slot).includes(d.skill));
      for(const a of repairs)assert.ok(a.slot>=c.notice&&a.slot>review[0].slot&&a.slot<=d.correctionBy&&free.get(a.reviewer+'@'+a.slot).includes(d.correctionSkill));
    }
  }
  assert.equal(new Set(prefixes).size,1);
  assert.deepEqual([...union].sort(),r.holds.map(x=>x.reviewer+'@'+x.slot).sort());
}
const kw=(c)=>{const {caseId,...shape}=c;return hash(shape)};
test('all 12 shapes x 7 horizons x 8 world counts, independent ID oracle and invariants',()=>{
  const stratum={},fingerprints=new Set(),latency=[],counts={prior:0,absences:0,joint:0,missingSkills:0};
  let admitted=0,maxNodes=0,metamorphic=0;
  const holdReasons={};
  for(const c of cases()){
    const want=oracle(c), t=performance.now(), r=solve(c);
    latency.push(performance.now()-t);
    assert.ok(r.branches,canonical(c));
    assert.deepEqual(r.admitted,want,canonical(c));
    assert.ok(verify(c,r).ok);
    independentlyValidate(c,r);
    const shape=c.reviewers.length+'R-'+c.drafts.length+'D';
    stratum[shape]=(stratum[shape]||0)+1;
    fingerprints.add(kw(c));
    for(const h of r.held)holdReasons[h.reason]=(holdReasons[h.reason]||0)+1;
    admitted+=r.admitted.length;maxNodes=Math.max(maxNodes,r.nodes);
    counts.prior+=Number(c.reserved.length>0);
    counts.absences+=Number(c.reviewers.some(x=>x.available.length===0));
    counts.joint+=Number(c.worlds.some(x=>Object.keys(x.corrections).length>=2));
    counts.missingSkills+=Number(c.drafts.some(x=>!c.reviewers.some(r=>r.skills.includes(x.skill))));
    const free=c.reviewers.find(x=>x.available.length<c.horizon);
    if(free){
      const t=Array.from({length:c.horizon},(_,i)=>i).find(i=>!free.available.includes(i));
      const expanded={...c,reviewers:c.reviewers.map(r=>r.id===free.id?{...r,available:[...r.available,t]}:r)};
      const more=solve(expanded);
      assert.ok(more.branches);assert.ok(more.admitted.length>=r.admitted.length);metamorphic++;
    }
    if(c.worlds.length<8){
      const harder={...c,worlds:[...c.worlds,{id:'added',corrections:Object.fromEntries(c.drafts.map(d=>[d.id,2]))}]};
      const fewer=solve(harder);
      assert.ok(fewer.branches);assert.ok(fewer.admitted.length<=r.admitted.length);metamorphic++;
    }
  }
  assert.equal(Object.keys(stratum).length,12);
  assert.ok(Object.values(stratum).every(x=>x===56));
  assert.ok(fingerprints.size>=620);
  assert.ok(Object.values(counts).every(x=>x>0));
  latency.sort((a,b)=>a-b);
  console.log('STRATIFIED '+JSON.stringify({seed:SEED,count:latency.length,distinct:fingerprints.size,stratum,counts,
    admitted,maxNodes,metamorphic,holdReasons,latencyMs:{min:latency[0],p50:latency[335],p95:latency[638],max:latency.at(-1)}}));
});
test('both tie breaks and accepted boundary, over-limit rejection, deterministic unknown',()=>{
  const d=(id,priority)=>({id,skill:'f',correctionSkill:'f',reviewBy:0,correctionBy:1,priority,authority:'ALLOW'});
  const c={caseId:'tie',revision:1,horizon:2,notice:1,reviewers:[{id:'r',skills:['f'],available:[0]}],
    drafts:[d('a',1),d('b',2),d('c',2)],worlds:[{id:'w0',corrections:{}}],reserved:[]};
  assert.deepEqual(solve(c).admitted,['b']);
  assert.deepEqual(solve({...c,drafts:[...c.drafts].reverse()}).admitted,['b']);
  const boundary={...c,horizon:8,notice:4,reviewers:Array.from({length:3},(_,i)=>({
    id:'r'+i,skills:['f'],available:[0,1,2,3,4,5,6,7]})),
    drafts:Array.from({length:4},(_,i)=>({...d('d'+i,1),reviewBy:3,correctionBy:7})),
    worlds:Array.from({length:8},(_,i)=>({id:'w'+i,corrections:{}}))};
  const result=solve(boundary);
  assert.ok(result.branches);assert.equal(result.admitted.length,4);independentlyValidate(boundary,result);
  assert.throws(()=>solve({...boundary,worlds:[...boundary.worlds,{id:'w8',corrections:{}}]}));
  assert.throws(()=>solve({...boundary,horizon:9}));
  assert.throws(()=>solve({...boundary,drafts:[...boundary.drafts,d('extra',1)]}));
  assert.throws(()=>solve({...boundary,reviewers:[...boundary.reviewers,{id:'extra',skills:['f'],available:[]}]}));
  const exhausted=solve(boundary,1,2000);
  assert.equal(exhausted.status,'COMPUTE_WITHHELD');assert.equal(exhausted.reason,'SEARCH_BUDGET');
  assert.equal(exhausted.branches,undefined);
  console.log('BOUNDARY '+JSON.stringify({admitted:result.admitted,nodes:result.nodes,exhausted}));
});

test('historical low-bit generator excludes 2R-2D; keep its exact red coverage',()=>{
  let state=SEED;
  const choice=n=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state%n};
  const shape={};
  for(let i=0;i<1000;i++){
    const h=3+choice(2),notice=1+choice(h-1),r=1+choice(2),d=1+choice(2);
    const key=r+'R-'+d+'D';
    shape[key]=(shape[key]||0)+1;
    for(let j=0;j<r;j++){
      if(choice(3)!==0)choice(2);
      for(let k=0;k<h;k++)choice(5);
    }
    for(let j=0;j<d;j++)for(const n of [2,2,h,h-notice,3,5])choice(n);
    for(let j=0;j<d;j++)choice(2);
  }
  assert.deepEqual(shape,{'2R-1D':554,'1R-2D':446});
  assert.equal(shape['2R-2D'],undefined);
  console.log('LEGACY_RED_COVERAGE '+JSON.stringify(shape));
});
