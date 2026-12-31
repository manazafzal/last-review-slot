import { test } from 'node:test';
import assert from 'node:assert/strict';
import {allocate,measure} from '../engine/triage-capacity.mjs';

test('all 16 four-message arrival patterns agree with a separate slot count',()=>{
  for(let mask=0;mask<16;mask++)for(const n of [1,2]){
    const input=Array.from({length:4},(_,i)=>({id:'h'+i,prediction:(mask>>i)&1}));
    const flags=input.filter(x=>x.prediction).length;
    const plan=allocate(input,n);
    assert.equal(plan.filter(x=>x.state==='SCHEDULED').length,Math.min(flags,n*2));
    assert.equal(plan.filter(x=>x.state==='WAITING').length,Math.max(0,flags-n*2));
    assert.equal(plan.filter(x=>x.state==='UNFLAGGED').length,4-flags);
  }
});
test('a missed alert and an unscheduled alert are different failures',()=>{
  const result=measure([1,1,1,0,1].map((candidate,i)=>({id:'h'+i,truth:1,candidate})),1);
  assert.equal(result.scheduledAlerts,3);
  assert.equal(result.waitingAlerts,1);
  assert.equal(result.missed,1);
});
test('invalid records, leaked labels, repeated IDs and missing capacity are rejected',()=>{
  const x={id:'h2',prediction:1};
  for(const input of [[],[x,x],[{...x,truth:1}],[{...x,prediction:null}]]){
    assert.throws(()=>allocate(input,1));
  }
  assert.throws(()=>allocate([x],0));
});
