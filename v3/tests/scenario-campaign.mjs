// Synthetic reviewer scheduling scenarios. No users, field data, external actions or model calls.
import assert from 'node:assert/strict';
import {writeFileSync,mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createHash} from 'node:crypto';
import {solve,verify} from '../engine/solver.mjs';
import {oracle,validatePlan} from './scenario-oracle.mjs';
import {solve as edgeSolve} from '../supabase/functions/proofweave-v3/solver.mjs';
import {solve as hostedSolve} from '../hosted/portfolio-v3/modules/proof/solver.mjs';
const out=process.argv[2]||(process.env.PROOFWEAVE_CAMPAIGN_OUTPUT
  ?join(process.env.PROOFWEAVE_CAMPAIGN_OUTPUT,'cases.jsonl')
  :new URL('../evidence/scenario-campaign/cases.jsonl',import.meta.url).pathname);
mkdirSync(dirname(out),{recursive:true});
const seed=0x9a2bf51d;
let state=seed;
function draw(n){ state^=state<<13; state^=state>>>17; state^=state<<5; return (state>>>0)%n}
const rand=(n)=>draw(n);
const pick=a=>a[rand(a.length)];
const range=n=>Array.from({length:n},(_,i)=>i);
const skills=['finance','compliance','operations','legal'];
const ids=['alice','bob','charlie'], docIds=['a','b','c','d'];
const seq=(a,b)=>a<b?-1:a>b?1:0;
const sha=s=>createHash('sha256').update(s).digest('hex');
const names=[
 ['urgent-finance','Treasury submits several urgent drafts ahead of a shortened deadline'],
 ['sick-specialist','A named specialist is absent across the workshop; reassignment must respect skills'],
 ['approval-pending','An approval is held on a high-priority document while other work is legitimate'],
 ['prior-commitments','Calendar already contains confirmed external commitments; usable capacity shrinks'],
 ['shared-reviewer','Only one reviewer can work and simultaneous requests compete for scarce time'],
 ['late-legal-handoff','A finance review may require a later legal correction from a different reviewer'],
 ['two-correction','A draft may require two corrective work units before its deadline'],
 ['correlated-rework','One revealed outcome can require corrections on multiple unrelated drafts'],
 ['late-information','The revision signal arrives late; no speculative corrective work is permitted'],
 ['priority-triage','One high-priority draft competes with ordinary drafts and scarce reviewers'],
 ['windowed-shifts','Part-time reviewers have staggered availability and small review windows'],
 ['revision-workload','A revised workload includes withdrawn authority and a cancelled calendar commitment'],
];
function generate(family,i){
 const h=4+rand(5);let notice=1+rand(h-1), nr=1+rand(3), nd=1+rand(4);
 if([0,2,7,9,11].includes(family))nd=2+rand(3);
 if([1,5,10].includes(family))nr=2+rand(2);
 if(family===4)nr=1;
 if(family===8)notice=h-1;
 const activeSkills=family===5?['finance','legal']:skills.slice(0,2+rand(3));
 const reviewers=range(nr).map(j=>{
   const skillSet=activeSkills.filter(()=>rand(3)!==0);
   const available=range(h).filter(()=>rand(3)!==0).slice(0,4);
   return {id:ids[j],skills:skillSet.length?skillSet:[pick(activeSkills)],available};
 });
 const drafts=range(nd).map(j=>({id:docIds[j],skill:pick(activeSkills),correctionSkill:pick(activeSkills),
   reviewBy:rand(h),correctionBy:notice+rand(h-notice),priority:1+rand(10),authority:rand(8)===0?'HOLD':'ALLOW'}));
 drafts[0].authority='ALLOW';
 const worlds=range(2+rand(5)).map(j=>({id:'w'+j,corrections:j===0?{}:Object.fromEntries(drafts.filter(()=>rand(3)===0).map(d=>[d.id,1+rand(2)]))}));
 const c={caseId:'q-'+family+'-'+i,revision:family===11?2+rand(6):1,horizon:h,notice,reviewers,drafts,worlds,reserved:[]};
 const reserveAny=()=>{
   const available=reviewers.flatMap(r=>r.available.map(slot=>({reviewer:r.id,slot})));
   if(available.length){c.reserved=[available.splice(rand(available.length),1)[0]];
     if(available.length&&rand(2))c.reserved.push(pick(available))}
 };
 const d=drafts[0],r=reviewers[0];
 if(family===0){for(const x of drafts)x.reviewBy=Math.min(x.reviewBy,notice-1);d.priority=10;}
 if(family===1){r.available=[];r.skills=[d.skill];}
 if(family===2){d.priority=10;d.authority='HOLD';drafts[1].authority='ALLOW';}
 if(family===3){if(!r.available.length)r.available=[rand(h)];reserveAny();}
 if(family===4){r.skills=activeSkills;}
 if(family===5){
   d.skill='finance';d.correctionSkill='legal';r.skills=['finance'];reviewers[1].skills=['legal'];
   worlds[1].corrections[d.id]=1;
 }
 if(family===6){worlds[1].corrections[d.id]=2;d.correctionBy=notice+rand(h-notice);}
 if(family===7){for(const x of drafts)worlds[1].corrections[x.id]=1+rand(2);}
 if(family===8){worlds[1].corrections[d.id]=1;d.reviewBy=notice-1;}
 if(family===9){d.priority=10;for(const x of drafts.slice(1))x.priority=1+rand(6);}
 if(family===10){
   r.available=range(h).filter(j=>j<notice).slice(0,3);
   reviewers[1].available=range(h).filter(j=>j>=notice).slice(-3);
 }
 if(family===11){
   drafts[1].authority='HOLD';reserveAny();if(c.reserved.length)c.reserved.pop();
 }
 return c;
}
const normative=new Map(),summary={seed,scope:'generated synthetic workload tests; no actual human or field observations',
  requested:1200,cases:0,pass:0,fail:0,status:{},dimensions:{},families:{},metamorphic:0,edgeParityChecks:0};
const rows=[];
for(const [f,[family,story]] of names.entries()){
 let accepted=0,attempt=0;
 while(accepted<100){
   const c=generate(f,attempt++);
   if(attempt>3000)throw Error('Unable to construct unique family cases');
   const {caseId,revision,...shape}=c;
   // Ignore identity, revision, priority-independent reviewer and world ordering in novelty check.
   const shapeDigest=sha(JSON.stringify({...shape,reviewers:shape.reviewers.map(r=>({...r,skills:[...r.skills].sort(),available:[...r.available].sort((a,b)=>a-b)})),
     worlds:shape.worlds.map(w=>w.corrections).map(x=>JSON.stringify(x)).sort(),
     reserved:[...shape.reserved].sort((a,b)=>seq(a.reviewer,b.reviewer)||a.slot-b.slot)}));
   if(normative.has(shapeDigest))continue;
   normative.set(shapeDigest,c.caseId);accepted++;
   const row={id:c.caseId,family,story,input:c,scenarioShapeSha256:shapeDigest};
   try {
     row.expectedAdmitted=oracle(c);
     const t=performance.now(),p=solve(c);row.latencyMs=Math.round((performance.now()-t)*1e3)/1e3;
     row.actual={status:p.status,admitted:p.admitted,held:p.held,branches:p.branches,holds:p.holds,nodes:p.nodes};
     validatePlan(c,p,row.expectedAdmitted);assert.equal(verify(c,p).ok,true);
     // Compare the separately packaged hosted solver on the same input.
     assert.deepEqual(edgeSolve(c),p);assert.deepEqual(hostedSolve(c),p);summary.edgeParityChecks++;
     // Human workflow perturbations: remove an approval, remove the one
     // confirmed external commitment, or add a new correction scenario.
     const shifted=structuredClone(c);let expectation;
     if(c.reserved.length){shifted.reserved.shift();expectation='cannot-decrease-after-cancellation'}
     else if(c.drafts.some(d=>d.authority==='ALLOW')){
       shifted.drafts.find(d=>d.authority==='ALLOW').authority='HOLD';expectation='cannot-increase-after-approval-withdrawal';
     }else{
       shifted.worlds.push({id:'wart',corrections:{[shifted.drafts[0].id]:2}});expectation='cannot-increase-after-additional-correction-world';
     }
     const shiftExpected=oracle(shifted),newPlan=solve(shifted);
     validatePlan(shifted,newPlan,shiftExpected);
     assert.ok(expectation==='cannot-decrease-after-cancellation'?newPlan.admitted.length>=p.admitted.length:newPlan.admitted.length<=p.admitted.length);
     row.revisionControl={expectation,input:shifted,expectedAdmitted:shiftExpected,actualAdmitted:newPlan.admitted};
     summary.metamorphic++;
     row.pass=true;summary.pass++;
   }catch(e){row.pass=false;row.error=String(e.stack||e);summary.fail++;}
   rows.push(row);summary.cases++;
   summary.families[family]=(summary.families[family]||0)+1;
   const kind=row.actual?.status||'ERROR';summary.status[kind]=(summary.status[kind]||0)+1;
   for(const [k,v] of Object.entries({priorCommitment:c.reserved.length>0,absentReviewer:c.reviewers.some(r=>!r.available.length),
     heldAuthority:c.drafts.some(d=>d.authority==='HOLD'),multipleDrafts:c.drafts.length>1,
     specialistHandoff:c.drafts.some(d=>d.skill!==d.correctionSkill),correlatedRework:c.worlds.some(w=>Object.keys(w.corrections).length>1),
     doubleCorrection:c.worlds.some(w=>Object.values(w.corrections).includes(2)),
     lateSignal:c.notice===c.horizon-1}))summary.dimensions[k]=(summary.dimensions[k]||0)+Number(v);
 }
}
summary.uniqueScenarioShapes=normative.size;
summary.latencyMs=Object.fromEntries([['p50',.5],['p95',.95],['max',1]].map(([name,p])=>{
 const all=rows.flatMap(x=>x.latencyMs===undefined?[]:[x.latencyMs]).sort((a,b)=>a-b);
 return [name,all[Math.max(0,Math.ceil(all.length*p)-1)]];
}));
writeFileSync(out,rows.map(x=>JSON.stringify(x)).join('\n')+'\n');
writeFileSync(out.replace(/\.jsonl$/,'.summary.json'),JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify(summary,null,2));
assert.equal(summary.pass,1200);
