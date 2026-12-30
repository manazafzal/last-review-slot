// Retrospective public review metadata drives inputs; all staffing, task
// granularity, authority and capacity constraints remain modeled assumptions.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {solve,verify} from '../engine/solver.mjs';
import {solve as edgeSolve} from '../supabase/functions/proofweave-v3/solver.mjs';
import {solve as hostedSolve} from '../hosted/portfolio-v3/modules/proof/solver.mjs';
import {oracle,validatePlan} from './scenario-oracle.mjs';
const folder=new URL('../evidence/scenario-campaign/',import.meta.url);
const out=process.env.PROOFWEAVE_CAMPAIGN_OUTPUT;
if(out)mkdirSync(out,{recursive:true});
const outputFile=name=>out?join(out,name):new URL(name,folder);
const raw=readFileSync(new URL('gerrit-review-workload.json',folder));
const manifest=JSON.parse(readFileSync(new URL('gerrit-review-workload.manifest.json',folder)));
const sha=x=>createHash('sha256').update(x).digest('hex');
assert.equal(sha(raw),manifest.snapshot_sha256);
const records=JSON.parse(raw);
assert.equal(new Set(records.map(r=>r.change)).size,records.length);
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
const parse=t=>Date.parse(t.slice(0,23).replace(' ','T')+'Z');
const hours=(a,b)=>Math.max(0,(parse(b)-parse(a))/3600000);
const slot=(h)=>clamp(Math.floor(Math.log2(1+h)),0,7);
const categories=['small-change','large-change','discussion'];
const profiles=[
 // Assumed small reviewer workshop, no connection to actual contributors.
 [{id:'alice',skills:categories,available:[0,1,2,3,4,5,6,7]},
  {id:'bob',skills:['small-change','discussion'],available:[0,2,4,6]}],
 [{id:'alice',skills:categories,available:[0,1,3,4]},
  {id:'bob',skills:['large-change','discussion'],available:[2,5,6,7]}],
 [{id:'alice',skills:['small-change','large-change'],available:[0,1,2,4,6]},
  {id:'bob',skills:['discussion'],available:[]}],
 [{id:'alice',skills:categories,available:[0,2,4,6]},
  {id:'bob',skills:['small-change'],available:[1,3,5,7]},
  {id:'charlie',skills:['discussion','large-change'],available:[2,3,6,7]}],
];
function fromRows(block,i){
 // Log-compressed observed duration is a synthetic deadline budget proxy.
 // No actual SLA, reviewer effort, or order of revisions is inferred.
 const spans=block.map(r=>hours(r.created,r.submitted||r.updated));
 assert.ok(spans.every(Number.isFinite));
 const notice=clamp(1+Math.floor(Math.max(...spans.map(slot))/2),1,5);
 const reviewers=structuredClone(profiles[i%profiles.length]);
 const drafts=block.map((r,j)=>{
   const changed=r.insertions+r.deletions;
   const skill=changed>=100?'large-change':'small-change';
   const correctionSkill=r.comments>=5?'discussion':skill;
   // A sensitivity condition excludes one abandoned draft on alternating
   // teams. It does not assert that real abandonment was a denied approval.
   const authority=(i%2===1&&r.status==='ABANDONED')?'HOLD':'ALLOW';
   const reviewBy=slot(spans[j]),correctionBy=clamp(Math.max(reviewBy+2,notice),notice,7);
   return {id:String.fromCharCode(97+j),skill,correctionSkill,reviewBy,correctionBy,
     priority:clamp(10-reviewBy,1,10),authority};
 });
 const observed=Object.fromEntries(block.flatMap((r,j)=>r.patchsets>1?[[drafts[j].id,Math.min(2,r.patchsets-1)]]:[]));
 const stress=Object.fromEntries(drafts.map(d=>[d.id,Math.min(2,(observed[d.id]||0)+1)]).filter((_,j)=>block[j].comments>0||j===0));
 const reserved=i%5===0?[{reviewer:'alice',slot:reviewers[0].available[0]}]:[];
 return {caseId:'gerrit-'+i,revision:1,horizon:8,notice,reviewers,drafts,
   worlds:[{id:'no-rework',corrections:{}},{id:'patchset-proxy',corrections:observed},{id:'extra-rework',corrections:stress}],reserved};
}
const evidence=[],statuses={},shapes=new Set(),count=Math.min(200,Math.floor(records.length/4));
let pass=0,clipped=0;
for(let i=0;i<count;i++){
 const real=records.slice(i*4,i*4+4);clipped+=real.filter(x=>x.patchsets>3).length;
 const input=fromRows(real,i);
 const {caseId,...shape}=input;const shapeSha256=sha(JSON.stringify(shape));shapes.add(shapeSha256);
 const row={caseId,sourceChanges:real.map(r=>r.change),sourceSnapshotSha256:manifest.snapshot_sha256,
   observedMetadata:real.map(r=>({created:r.created,updated:r.updated,submitted:r.submitted,
     status:r.status,patchsets:r.patchsets,comments:r.comments,insertions:r.insertions,deletions:r.deletions})),
   assumptionProfile:i%4,input,shapeSha256};
 try{
   const expected=oracle(input),t=performance.now(),result=solve(input);
   row.latencyMs=Math.round((performance.now()-t)*1000)/1000;
   row.expectedAdmitted=expected;
   row.actual={admitted:result.admitted,status:result.status,reason:result.reason,held:result.held,branches:result.branches,holds:result.holds};
   validatePlan(input,result,expected);assert.ok(verify(input,result).ok);
   assert.deepEqual(edgeSolve(input),result);assert.deepEqual(hostedSolve(input),result);
   statuses[result.status]=(statuses[result.status]||0)+1;
   row.pass=true;pass++;
 }catch(e){row.pass=false;row.error=String(e.stack||e);}
 evidence.push(row);
}
const summary={scope:'Retrospective actual public software review metadata, synthetic workforce and hypothetical correction scheduling. Not actual Gerrit reviewer schedules or human acceptance outcomes.',
 snapshotSha256:manifest.snapshot_sha256,sourceRecords:records.length,recordsUsed:count*4,
 cases:count,uniqueScenarioShapes:shapes.size,pass,fail:count-pass,statuses,
 clippedPatchsetReworkProxies:clipped,metadataPeriod:[records[0]?.created,records.at(-1)?.created]};
writeFileSync(outputFile('gerrit-cases.jsonl'),evidence.map(r=>JSON.stringify(r)).join('\n')+'\n');
writeFileSync(outputFile('gerrit-summary.json'),JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify(summary,null,2));
assert.equal(pass,count);
assert.ok(count>=100,'Need >=400 public workload records for meaningful coverage');
