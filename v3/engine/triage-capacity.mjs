// Local research adapter. The solver never receives ground truth.
import { previewTailCapacity, TAIL_POLICY } from './tail-capacity.mjs';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

export function allocate(inputs, reviewers) {
  if (![1,2].includes(reviewers) || !Array.isArray(inputs) || inputs.length < 1 ||
      inputs.length > 10000 || new Set(inputs.map(x=>x.id)).size !== inputs.length ||
      !inputs.every(x=>/^h[0-9]+$/.test(x.id) && typeof x.id === 'string' &&
        [0,1].includes(x.prediction) && Object.keys(x).sort().join(',')==='id,prediction'))
    throw new TypeError('Expected unique, complete, unlabelled prediction records');
  const decisions=[];
  for(let offset=0;offset<inputs.length;offset+=4) {
    // No carry-over. Give every flag a first review and reserve one later correction.
    const batch=inputs.slice(offset,offset+4);
    const drafts=batch.filter(x=>x.prediction).map(({id})=>({
      id, skill:'triage', correctionSkill:'triage', priority:1, reviewBy:1,
      correctionBy:3, authority:'ALLOW'
    }));
    const accepted=new Set();
    if(drafts.length) {
      const input={
        caseId:'batch-'+offset,revision:1,horizon:4,notice:2,drafts,reserved:[],
        reviewers:Array.from({length:reviewers},(_,i)=>({
          id:'reviewer-'+i,skills:['triage'],available:[0,1,2,3]
        })),
        worlds:[{id:'none',corrections:{}}]
      };
      const result=previewTailCapacity(input,{
        version:TAIL_POLICY,maxCorrections:Object.fromEntries(drafts.map(d=>[d.id,1]))
      });
      if(!result.plan)throw Error('Capacity unknown. Do not count holds as successful reviews.');
      for(const id of result.admitted)accepted.add(id);
    }
    for(const {id,prediction} of batch)decisions.push({
      id,state:prediction===0?'UNFLAGGED':accepted.has(id)?'SCHEDULED':'WAITING'
    });
  }
  return decisions;
}

export function measure(rows, reviewers) {
  if(!Array.isArray(rows)||!rows.every(r=>[0,1].includes(r.truth)))
    throw Error('Reference labels required for retrospective scoring');
  const plan=allocate(rows.map(r=>({id:r.id,prediction:r.candidate})),reviewers);
  const alerts=rows.filter(r=>r.truth===1).length;
  const flagged=rows.filter(r=>r.candidate===1).length;
  const scheduled=plan.filter(d=>d.state==='SCHEDULED').length;
  const waiting=flagged-scheduled;
  const missed=rows.filter(r=>!r.candidate&&r.truth===1).length;
  const scheduledAlerts=plan.filter((d,i)=>d.state==='SCHEDULED'&&rows[i].truth===1).length;
  return {reviewers,messages:rows.length,alerts,flagged,scheduled,waiting,missed,
    scheduledAlerts,waitingAlerts:alerts-missed-scheduledAlerts,
    scope:'Synthetic four-message windows in file order. No actual human decisions.'};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const data=JSON.parse(readFileSync(process.argv[2],'utf8'));
  const rows=[...data.original.rows,...data.repeat.rows];
  if(data.original.rows.length!==120||data.repeat.rows.length!==240||
     !rows.every((r,i)=>r.id==='h'+i && Number.isFinite(r.score) &&
       Number.isFinite(data.chosen.cutoff) && Number(r.score>=data.chosen.cutoff)===r.candidate))
    throw Error('Expected both complete historical runs in source order');
  console.log(JSON.stringify([1,2].map(n=>measure(rows,n)),null,2));
}
