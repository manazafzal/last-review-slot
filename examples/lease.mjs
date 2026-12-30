// Optional sibling checkouts provide the research components. No hosted dependencies.
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {solve,verify} from '../v3/engine/solver.mjs';
import {baseCase} from '../v3/engine/fixtures.mjs';
const run=randomUUID();
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const call=(file,...args)=>JSON.parse(execFileSync('python',['-B',file,...args],{
 cwd:fileURLToPath(new URL('.',import.meta.url)),stdio:['ignore','pipe','inherit'],timeout:10000
}));
async function main(){
 const {makeDocument}=await import('../../frontier-enterprise-ai/studies/decision-register-v3/edge/facts.mjs');
 const {notice,supported}=await import('../../frontier-enterprise-ai/studies/decision-register-v3/edge/notice.mjs');
 const {inspectTool}=await import('../../frontier-enterprise-ai/studies/offline-v1/fixture.mjs');
 const {bind}=await import('../../frontier-enterprise-ai/apps/design-v1.mjs');
 const [old,next]=call('revisions.py');
 const doc=r=>makeDocument({id:'lease',version:r.version,
  text:'🏡 Lease L1\nAmount '+r.amount+' AUD\nNotice date '+r.date});
 const prior=await notice(await doc(old));
 // Synthetic, separately stipulated prior confirmation. No actual reviewer.
 const comparison=[{id:'same',slice:'lease',truth:1},{id:'changed',slice:'lease',truth:0}];
 const scored=bind(comparison,comparison.map(x=>({...x,baseline:x.truth,candidate:1})));
 const blocked=scored.some(x=>x.candidate!==x.truth);
 assert.ok(blocked);
 for(const [name,r,available,expected] of [['same',old,true,'RETAIN'],['changed',next,true,'REPLAN'],['absent',next,false,'HOLD']]){
  const document=await doc(r), proposed=await notice(document);
  assert.ok(await supported(document,proposed));
  const valid=await supported(document,prior);
  const request=baseCase('lease',r.version);
  if(!available)request.reviewers[0].available=[];
  const plan=valid?null:solve(request);
  if(plan)assert.ok(verify(request,plan).ok);
  const outcome=valid?'RETAIN':plan.admitted.length?'REPLAN':'HOLD';
  assert.equal(outcome,expected);
  const capability=await inspectTool('draft_local',{});
  assert.deepEqual(capability,{decision:'DENY',dispatches:[]});
  const atlas=call('atlas.py',outcome);
  const trace={run,trace_id:randomUUID(),name,mode:'fictional adapter',input:hash(r),proposed,
   task:'date-support-v1',model:'BLOCK',branch:'manual',priorStillValid:valid,outcome,
   schedule:hash(plan),capability,atlas:atlas.status,observation:hash(atlas)};
  console.log(JSON.stringify({...trace,digest:hash(trace)}));
 }
}
main().catch(err=>{
 if(err.code==='ERR_MODULE_NOT_FOUND'||err.code==='ENOENT')console.error('UNAVAILABLE',err.url??err.path);
 else console.error(err);
 process.exitCode=1;
});
