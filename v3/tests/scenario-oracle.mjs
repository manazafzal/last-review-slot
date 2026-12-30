import assert from 'node:assert/strict';
const range=n=>Array.from({length:n},(_,i)=>i);
const seq=(a,b)=>a<b?-1:a>b?1:0;
// Independent formulation: enumerate review assignments, then run a
// separate bipartite matching of correction work units to remaining cells.
// Intersect feasible pre-disclosure review assignments across all worlds.
// This is not a call to the candidate solver / candidate verifier.
export function oracle(c){
 const free=c.reviewers.flatMap(r=>r.available.map(t=>({user:r.id,t,skills:r.skills})))
  .filter(k=>!c.reserved.some(r=>r.reviewer===k.user&&r.slot===k.t));
 const eligible=c.drafts.filter(d=>d.authority==='ALLOW').sort((a,b)=>seq(a.id,b.id));
 const subsets=range(1<<eligible.length).map(mask=>eligible.filter((_,i)=>mask&(1<<i)));
 const pr=ds=>ds.reduce((sum,d)=>sum+d.priority,0);
 subsets.sort((a,b)=>b.length-a.length||pr(b)-pr(a)||seq(a.map(x=>x.id).join(','),b.map(x=>x.id).join(',')));
 function commonPrefix(selected,w){
   const pre=new Set();
   const reviewChoices=selected.map(d=>free.map((cell,i)=>[cell,i]).filter(([cell])=>cell.t<=d.reviewBy&&cell.skills.includes(d.skill)));
   const reviewAssignment=[];
   function finish(used){
     const correctionChoices=[];
     for(const [j,d] of selected.entries()){
       const base=reviewAssignment[j][0];
       const opts=free.flatMap((cell,i)=>cell.t>=c.notice&&cell.t>base.t&&cell.t<=d.correctionBy&&
         cell.skills.includes(d.correctionSkill)&&!used.has(i)?[i]:[]);
       for(let x=0;x<(w.corrections[d.id]||0);x++)correctionChoices.push(opts);
     }
     correctionChoices.sort((a,b)=>a.length-b.length);
     // augmenting paths (maximum bipartite matching) independently prove
     // all unit corrections can use different cells.
     const owner=new Map();
     function augment(task,seen){
       for(const cell of correctionChoices[task]){
         if(seen.has(cell))continue;seen.add(cell);
         if(!owner.has(cell)||augment(owner.get(cell),seen)){owner.set(cell,task);return true;}
       }
       return false;
     }
     if(!correctionChoices.every((_,i)=>augment(i,new Set())))return;
     pre.add(reviewAssignment.flatMap(([cell],i)=>cell.t<c.notice?[selected[i].id+'@'+cell.user+':'+cell.t]:[]).join('|'));
   }
   function choose(i,used){
     if(i===selected.length){finish(used);return;}
     for(const pair of reviewChoices[i]){
       if(used.has(pair[1]))continue;
       reviewAssignment.push(pair);used.add(pair[1]);choose(i+1,used);used.delete(pair[1]);reviewAssignment.pop();
     }
   }
   choose(0,new Set()); return pre;
 }
 for(const subset of subsets){
   let possible=null;
   for(const world of c.worlds){
     const next=commonPrefix(subset,world);
     possible=possible===null?next:new Set([...possible].filter(x=>next.has(x)));
     if(!possible.size)break;
   }
   if(possible?.size)return subset.map(d=>d.id);
 }
 throw Error('Empty subset must be feasible');
}
export function validatePlan(c,p,want) {
 assert.deepEqual(p.admitted,want);
 assert.equal(p.status,want.length===c.drafts.length?'ADMIT_ALL':want.length?'PARTIAL':'HOLD');
 assert.deepEqual(p.held.map(x=>x.draft).sort(),c.drafts.filter(d=>!want.includes(d.id)).map(d=>d.id).sort());
 const all=new Set(),signatures=new Set(),roster=new Map(c.reviewers.map(r=>[r.id,r]));
 for(const world of c.worlds){
   const events=p.branches[world.id],used=new Set();
   signatures.add(JSON.stringify(events.filter(e=>e.slot<c.notice)));
   assert.deepEqual(events,[...events].sort((a,b)=>a.slot-b.slot||seq(a.reviewer,b.reviewer)));
   for(const e of events){
     const cell=e.reviewer+'@'+e.slot,reviewer=roster.get(e.reviewer);
     assert.ok(reviewer.available.includes(e.slot));
     assert.ok(!c.reserved.some(k=>k.reviewer===e.reviewer&&k.slot===e.slot));
     assert.ok(!used.has(cell));used.add(cell);all.add(cell);
     assert.ok(want.includes(e.draft));
   }
   for(const id of want){
     const d=c.drafts.find(x=>x.id===id),actions=events.filter(e=>e.draft===id);
     const base=actions.filter(x=>x.kind==='REVIEW'),repair=actions.filter(x=>x.kind==='CORRECT');
     assert.equal(d.authority,'ALLOW');
     assert.equal(base.length,1);assert.equal(repair.length,world.corrections[id]||0);
     assert.ok(base[0].slot<=d.reviewBy&&roster.get(base[0].reviewer).skills.includes(d.skill));
     for(const e of repair)assert.ok(e.slot>=c.notice&&e.slot>base[0].slot&&e.slot<=d.correctionBy&&roster.get(e.reviewer).skills.includes(d.correctionSkill));
     assert.equal(base.length+repair.length,actions.length);
   }
 }
 assert.equal(signatures.size,1);
 assert.deepEqual(p.holds.map(x=>x.reviewer+'@'+x.slot).sort(),[...all].sort());
}
