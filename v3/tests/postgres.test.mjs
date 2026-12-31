import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import pg from 'pg';
import {Coordinator,conflictHash} from '../engine/coordinator.mjs';
import {baseCase,multiCase} from '../engine/fixtures.mjs';
import {hash,solve,verify} from '../engine/solver.mjs';
import {prepareTailCase,TAIL_POLICY} from '../engine/tail-capacity.mjs';
import {signEnvelope,verifyEnvelope,verifyHistoricalEnvelope,POLICY} from '../engine/signatures.mjs';
import {verifyHistory} from '../engine/audit.mjs';
import {createHandler} from '../supabase/functions/proofweave-v3/handler.mjs';

const admin=new pg.Pool({connectionString:process.env.PROOF_ADMIN,max:5});
const operator=new pg.Pool({connectionString:process.env.PROOF_OPERATOR,max:8});
const rKeys=generateKeyPairSync('ed25519'),signer=generateKeyPairSync('ed25519');
const wall=Math.floor(Date.now()/1000),keyWindow={notBefore:wall-60,notAfter:wall+3600,revokedAt:null,snapshotVersion:'reviewer-registry-v3'};
const trust={reviewerKeys:new Map([['alice',{keyId:'reviewer-alice-v3',
  publicKey:rKeys.publicKey,...keyWindow,drafts:['a','b','c']}]]),
  receiptKey:{keyId:'receipt-v3',...signer,...keyWindow,snapshotVersion:'receipt-registry-v3'}};
const control=new Coordinator(operator,trust);
const cases=new Map();
function signature(c,snapshot,overrides={},key=rKeys.privateKey) {
  return signEnvelope('approval',{scope:'synthetic-review-authorization',
    caseId:c.caseId,revision:c.revision,draft:'a',reviewerId:'alice',
    evidenceHash:hash(c),rosterHash:hash(c.reviewers),policyVersion:POLICY,
    calendarRevision:snapshot.calendarRevision,conflictHash:conflictHash(snapshot),
    nonce:randomUUID(),expiresAt:snapshot.now+60,...overrides},'reviewer-alice-v3',key,{issuedAt:snapshot.now,snapshotVersion:keyWindow.snapshotVersion});
}
const snapshot=(id)=>control.snapshot(id);
async function seed(c){
  cases.set(c.caseId,c);
  await admin.query('INSERT INTO portfolio_v3_proof.case_revisions(case_id,revision,evidence_hash,payload) VALUES($1,$2,$3,$4::jsonb)',
   [c.caseId,c.revision,hash(c),JSON.stringify(c)]);
  await admin.query('INSERT INTO portfolio_v3_proof.case_head VALUES($1,$2)',[c.caseId,c.revision]);
}
async function request(c,overrides={}){
  const s=await snapshot(c.caseId);
  return {operationId:randomUUID(),caseId:c.caseId,revision:c.revision,evidenceHash:hash(c),
    expectedCalendar:s.calendarRevision,leaseSeconds:60,approvals:[signature(c,s)],...overrides};
}
async function transition(c,res,kind,overrides={}){
  const s=await snapshot(c.caseId);
  return {operationId:randomUUID(),caseId:c.caseId,reservationId:res.payload.reservationId,
    expectedCalendar:s.calendarRevision,kind,newCase:null,observation:null,leaseToken:res.payload.leaseToken,fences:res.payload.fences,
    throughSlot:s.elapsedThrough,...overrides};
}
const evidence={cases:[],checks:{},scope:'Disposable actual PostgreSQL (runtime version below); synthetic fixtures, no hosted data'};
function pass(name,extra=true){evidence.checks[name]=extra}
async function checkReceipt(r,kind){assert.equal(r.payload.kind,kind);assert.ok(verifyEnvelope('receipt',r,'receipt-v3',signer.publicKey))}
async function readRows(){const r=await admin.query('SELECT e.*,o.receipt FROM portfolio_v3_proof.events e JOIN portfolio_v3_proof.receipt_outbox o USING(operation_id) ORDER BY sequence');return r.rows}
async function projection(){
 const c=(await admin.query('SELECT * FROM portfolio_v3_proof.calendar')).rows[0];
 return {...c,active:(await admin.query('SELECT * FROM portfolio_v3_proof.active_slots')).rows,
  spent:(await admin.query('SELECT * FROM portfolio_v3_proof.spent_slots')).rows,
  epochs:(await admin.query('SELECT * FROM portfolio_v3_proof.slot_epochs')).rows,
  outbox:(await admin.query('SELECT * FROM portfolio_v3_proof.receipt_outbox')).rows,
  reservations:(await admin.query('SELECT * FROM portfolio_v3_proof.reservations')).rows,
  consumed:(await admin.query('SELECT * FROM portfolio_v3_proof.consumed_approvals')).rows,
  heads:(await admin.query('SELECT h.case_id,h.revision,r.evidence_hash FROM portfolio_v3_proof.case_head h JOIN portfolio_v3_proof.case_revisions r USING(case_id,revision)')).rows};
}

test('Actual PostgreSQL lifecycle, auth, rollback, race and append-only audit',async(t)=>{
  try {
    const c=baseCase('fixture-a'), d=baseCase('fixture-b'), e=baseCase('fixture-c');
    for(const x of [c,d,e])await seed(x);
    const initial=await snapshot(c.caseId);
    assert.equal((await control.reserve(await request(c,{approvals:[true]}))).status,'NO_TRUSTED_APPROVAL');
    const fake=generateKeyPairSync('ed25519');
    for(const approval of [signature(c,initial,{},fake.privateKey),signature(c,initial,{expiresAt:initial.now-1}),
      signature(c,initial,{evidenceHash:'0'.repeat(64)}),signature(c,initial,{reviewerId:'bob'}),
      signature(c,initial,{policyVersion:'old-policy'}),signature(c,initial,{rosterHash:'0'.repeat(64)}),
      signature(c,initial,{conflictHash:'0'.repeat(64)}),signature(c,initial,{calendarRevision:99})]) {
      assert.equal((await control.reserve(await request(c,{approvals:[approval]}))).status,'NO_TRUSTED_APPROVAL');
    }
    pass('unsigned_wrong_key_expired_stale_reviewer_policy_roster_denied');
    // Actual transaction rollback after intended SQL mutation, before commit. No response escaped.
    const beforeRollback=await projection(), transaction=await operator.connect();
    try{
      await transaction.query('BEGIN');
      const inTx=new Coordinator(transaction,{...trust,receiptClient:operator});
      let signCalls=0;inTx.signed=()=>{signCalls++;throw Error('uncommitted signing forbidden')};
      const provisional=await inTx.reserve(await request(c));
      assert.equal(provisional.status,'UNCOMMITTED_OR_PENDING');assert.equal(signCalls,0);
      await transaction.query('ROLLBACK');
    } finally{transaction.release()}
    assert.deepEqual(await projection(),beforeRollback);assert.equal((await readRows()).length,0);
    pass('rollback_no_reservation_no_receipt_no_slot');
    const timeBound=new Coordinator(operator,{...trust,planningMs:0});
    const tooLate=await timeBound.reserve(await request(c));
    assert.deepEqual(tooLate,{status:'COMPUTE_WITHHELD',reason:'TIME_BUDGET'});
    assert.deepEqual(await projection(),beforeRollback);
    pass('time_budget_fail_closed_before_mutation');
    // Real lock waiting crosses a nonzero solve/commit deadline.
    const lock=await admin.connect(), lockBefore=await projection(), lockReq=await request(c);
    try {
      await lock.query('BEGIN');
      await lock.query('SELECT revision FROM portfolio_v3_proof.calendar WHERE singleton FOR UPDATE');
      const delayed=new Coordinator(operator,{...trust,planningMs:100}).reserve(lockReq);
      await wait(350);
      await lock.query('COMMIT');
      assert.equal((await delayed).status,'TIME_BUDGET');
    }finally{await lock.query('ROLLBACK');lock.release()}
    assert.deepEqual(await projection(),lockBefore);
    pass('actual_contended_postgres_deadline_no_mutation');
    // Simulated post-commit crash: durable pending record, no signature or client receipt.
    const crashRequest=await request(c), deferred=new Coordinator(operator,{...trust,deferReceiptIssuance:true});
    const pending=await deferred.reserve(crashRequest);
    assert.equal(pending.status,'COMMITTED_PENDING_RECEIPT');
    assert.equal((await projection()).outbox.filter(x=>x.receipt===null).length,1);
    const rotatedKey=generateKeyPairSync('ed25519');
    const rotated=new Coordinator(operator,{...trust,receiptKey:{
      ...rotatedKey,...keyWindow,keyId:'receipt-v4',snapshotVersion:'receipt-registry-v4'}});
    assert.equal((await rotated.recoverPending())[0].status,'RECEIPT_KEY_UNAVAILABLE');
    assert.equal((await projection()).outbox.filter(x=>x.receipt===null).length,1);
    pass('pending_receipt_rotation_holds_without_original_signing_identity');
    const restarted=new Coordinator(operator,trust);
    const [pendingOne,pendingTwo]=await Promise.all([restarted.recoverPending(),control.recoverPending()]);
    const published=await control.reserve(crashRequest);
    await checkReceipt(published,'RESERVED');
    for(const x of [...pendingOne,...pendingTwo])assert.deepEqual(x,published);
    assert.equal((await projection()).outbox.filter(x=>x.receipt===null).length,0);
    assert.equal((await projection()).outbox.length,1);
    pass('postcommit_outbox_restart_and_concurrent_idempotent_publication');
    const cancelA=await transition(c,published,'CANCELLED'),cancelB={...cancelA,operationId:randomUUID()};
    const closure=await Promise.all([control.transition(cancelA),control.transition(cancelB)]);
    assert.equal(closure.filter(x=>x.payload?.kind==='CANCELLED').length,1);
    assert.ok(closure.some(x=>['STALE_CALENDAR','NOT_ACTIVE'].includes(x.status)));
    pass('atomic_concurrent_closure_one_event',closure.map(x=>x.payload?.kind||x.status));
    // Force a genuine TOCTOU schedule: duplicate prior lookup happens before
    // the original commits, but duplicate snapshot deliberately follows it.
    const retryRequest=await request(c), delayedRetry=new Coordinator(operator,trust);
    let snapshotReached, resumeSnapshot;
    const reached=new Promise(resolve=>{snapshotReached=resolve});
    const resume=new Promise(resolve=>{resumeSnapshot=resolve});
    const originalSnapshot=delayedRetry.snapshot.bind(delayedRetry);
    delayedRetry.snapshot=async id=>{snapshotReached();await resume;return originalSnapshot(id)};
    const retryPromise=delayedRetry.reserve(retryRequest);
    await reached;
    const initialReceipt=await control.reserve(retryRequest);
    await checkReceipt(initialReceipt,'RESERVED');
    resumeSnapshot();
    const duplicateReceipt=await retryPromise;
    assert.deepEqual(duplicateReceipt,initialReceipt,'stable same-operation result across delayed snapshot');
    await checkReceipt(await control.transition(await transition(c,initialReceipt,'CANCELLED')),'CANCELLED');
    pass('duplicate_rechecked_after_snapshot_race');
    // Separate clients synchronize before the same calendar revision.
    // One operation is committed per contention round. Losers must not
    // allocate cells; cancellation resets capacity before the next round.
    const loadPool=new pg.Pool({connectionString:process.env.PROOF_OPERATOR,max:16});
    const loadResults=[];
    async function auditNow(){
      const a=verifyHistory(await readRows(),await projection(),'receipt-v3',signer.publicKey);
      assert.ok(a.ok,JSON.stringify(a));return a;
    }
    try {
      for(const concurrency of [1,4,16]){
        const elapsed=[],lockWait=[],txDurations=[];
        let wins=0,conflicts=0;
        for(let round=0;round<8;round++){
          const clients=await Promise.all(Array.from({length:concurrency},()=>loadPool.connect()));
          const reqs=await Promise.all(clients.map(()=>request(c)));
          const pids=await Promise.all(clients.map(x=>x.query('SELECT pg_backend_pid() AS id')));
          assert.equal(new Set(pids.map(x=>x.rows[0].id)).size,concurrency);
          let start;
          const barrier=new Promise(resolve=>{start=resolve});
          const began=performance.now();
          try{
            const jobs=clients.map(async (client,i)=>{
              await barrier;
              const t=performance.now();
              // Instrument actual mutation function elapsed, which includes
              // calendar lock, SQL validation and writes; no subtraction guess.
              const instance=new Coordinator(client,{...trust,receiptClient:operator});
              const call=instance.call.bind(instance);
              instance.call=async(name,...args)=>{
                const a=performance.now();
                try{return await call(name,...args)}finally{
                  if(name==='reserve')txDurations.push(performance.now()-a);
                }
              };
              const result=await instance.reserve(reqs[i]);
              elapsed.push(performance.now()-t);return result;
            });
            start();const results=await Promise.all(jobs);
            const winner=results.filter(x=>x.payload?.kind==='RESERVED');
            assert.equal(winner.length,1);
            wins++;
            assert.ok(results.every(x=>x.payload||['STALE_CALENDAR','ACTIVE_RESERVATION','CAPACITY_CONFLICT'].includes(x.status)));
            conflicts+=results.length-1;
            assert.equal((await projection()).active.length,winner[0].payload.holds.length);
            await auditNow();
            await control.transition(await transition(c,winner[0],'CANCELLED'));
            assert.equal((await projection()).active.length,0);
            await auditNow();
          }finally{for(const client of clients)client.release()}
          // Explicit calendar-lock probe on separate admin clients:
          // fixed 2ms hold, no mutation; isolates lock contention.
          const lockPool=new pg.Pool({connectionString:process.env.PROOF_ADMIN,max:16});
          try{
            const ls=await Promise.all(Array.from({length:concurrency},()=>lockPool.connect()));
            let release;const open=new Promise(resolve=>{release=resolve});
            const locked=ls.map(async client=>{
              await client.query('BEGIN');
              await open;
              const t=performance.now();
              try{
                await client.query('SELECT revision FROM portfolio_v3_proof.calendar WHERE singleton FOR UPDATE');
                lockWait.push(performance.now()-t);
                await wait(2);
                await client.query('COMMIT');
              }finally{await client.query('ROLLBACK');client.release()}
            });
            release();await Promise.all(locked);
          }finally{await lockPool.end()}
          // Throughput records end-to-end mixed benchmark cycle: request
          // race + audits + lock probe. It is not server throughput.
          elapsed.elapsedWall=(elapsed.elapsedWall||0)+performance.now()-began;
        }
        const p95=x=>[...x].sort((a,b)=>a-b)[Math.ceil(x.length*.95)-1];
        loadResults.push({concurrency,rounds:8,attempts:elapsed.length,wins,conflicts,
          mixedCycleAttemptsPerSecond:elapsed.length/(elapsed.elapsedWall/1000),
          latencyMs:elapsed,mutationSqlMs:txDurations,probeLockWaitMs:lockWait,
          p95LatencyMs:p95(elapsed),p95MutationSqlMs:p95(txDurations),p95ProbeLockWaitMs:p95(lockWait)});
      }
    }finally{await loadPool.end()}
    pass('barrier_load_and_verified_projection_after_every_round',loadResults);
    const same=await request(c), competing=await request(d);
    const proposals=await Promise.all([control.reserve(same),control.reserve(competing)]);
    const winner=proposals.findIndex(x=>x.payload?.kind==='RESERVED');
    assert.notEqual(winner,-1); assert.equal(proposals.filter(x=>x.payload).length,1);
    assert.ok(['STALE_CALENDAR','CAPACITY_CONFLICT','HOLD'].includes(proposals[1-winner].status));
    const winCase=[c,d][winner],winRequest=[same,competing][winner],r=proposals[winner];
    await checkReceipt(r,'RESERVED');
    pass('concurrent_admission_one_commit',proposals.map(x=>x.payload?.kind||x.status));
    const duplicate=await Promise.all([control.reserve(winRequest),control.reserve(winRequest)]);
    for(const response of duplicate)assert.deepEqual(response,r);
    const replay=await new Coordinator(operator,trust).reserve(winRequest);
    assert.deepEqual(replay,r); assert.equal((await control.reserve({...winRequest,leaseSeconds:61})).status,'CONFLICT');
    pass('lost_ack_retry_same_signed_result_and_conflict');
    const tampered=structuredClone(r);tampered.payload.admitted=['b'];
    assert.equal(verifyEnvelope('receipt',tampered,'receipt-v3',signer.publicKey),false);
    pass('receipt_ed25519_tampering');
    const cancel=await transition(winCase,r,'CANCELLED');
    const cancelled=await control.transition(cancel);await checkReceipt(cancelled,'CANCELLED');
    assert.deepEqual(await control.transition(cancel),cancelled);
    assert.equal((await snapshot(winCase.caseId)).slots.length,0);
    assert.equal((await control.reserve(await request(winCase,{approvals:winRequest.approvals}))).status,'NO_TRUSTED_APPROVAL');
    const current=await snapshot(winCase.caseId);
    const reSigned=signature(winCase,current,{nonce:winRequest.approvals[0].payload.nonce});
    assert.equal((await control.reserve(await request(winCase,{approvals:[reSigned]}))).status,'APPROVAL_ALREADY_CONSUMED');
    pass('cancel_releases_future_and_prevents_approval_replay');
    // Same signed nonce under another signed claim still cannot re-use the identity if eligible.
    const expiredLease=await control.reserve(await request(winCase,{leaseSeconds:1}));
    await checkReceipt(expiredLease,'RESERVED');
    const earlyExpire=await control.transition(await transition(winCase,expiredLease,'EXPIRED'));
    assert.equal(earlyExpire.status,'NOT_EXPIRED');
    await wait(2100);
    const doneAfterExpiry=await control.transition(await transition(winCase,expiredLease,'DONE',{
       observation:{world:'clear',actions:expiredLease.payload.branches.clear},throughSlot:0}));
    assert.equal(doneAfterExpiry.status,'LEASE_EXPIRED');
    const expired=await control.transition(await transition(winCase,expiredLease,'EXPIRED'));
    await checkReceipt(expired,'EXPIRED');assert.equal((await snapshot(winCase.caseId)).slots.length,0);
    pass('lease_expiry_distinct_from_approval_expiry_and_done_blocked');
    const s0=await request(winCase);const beforeSup=await control.reserve(s0);
    await checkReceipt(beforeSup,'RESERVED');
    assert.ok(beforeSup.payload.fences.every(x=>x.epoch>expiredLease.payload.fences.find(y=>y.reviewer===x.reviewer&&y.slot===x.slot).epoch));
    const unchanged=await projection();
    assert.equal((await control.transition(await transition(winCase,expiredLease,'CANCELLED'))).status,'NOT_ACTIVE');
    assert.equal((await control.transition(await transition(winCase,beforeSup,'CANCELLED',{
      leaseToken:expiredLease.payload.leaseToken,fences:expiredLease.payload.fences}))).status,'STALE_FENCE');
    assert.deepEqual(await projection(),unchanged);
    pass('expired_worker_fenced_after_reacquisition');
    const newCase={...winCase,revision:2,reviewers:winCase.reviewers.map(x=>x.id==='alice'?{...x,available:[1,2,3,4,5]}:x)};
    const sup=await control.transition(await transition(winCase,beforeSup,'SUPERSEDED',{newCase: newCase}));
    await checkReceipt(sup,'SUPERSEDED');
    assert.equal((await snapshot(winCase.caseId)).case.revision,2);
    const revisions=(await admin.query('SELECT revision,payload,evidence_hash FROM portfolio_v3_proof.case_revisions WHERE case_id=$1 ORDER BY revision',[winCase.caseId])).rows;
    assert.equal(revisions.length,2);
    assert.deepEqual(revisions[0].payload,winCase);
    assert.equal(revisions[0].evidence_hash,hash(winCase));
    assert.equal(revisions[1].evidence_hash,hash(newCase));
    pass('old_immutable_revision_still_readable');

    assert.equal((await control.reserve(await request(winCase))).status,'STALE_EVIDENCE');
    assert.equal((await control.reserve(await request(newCase,{approvals:s0.approvals}))).status,'NO_TRUSTED_APPROVAL');
    const afterSup=await control.reserve(await request(newCase));await checkReceipt(afterSup,'RESERVED');
    assert.equal(afterSup.payload.holds.some(x=>x.reviewer==='alice'&&x.slot===0),false);
    assert.equal((await control.transition(await transition(newCase,afterSup,'DONE'))).status,'NOT_EXECUTING');
    const claimRequest=await transition(newCase,afterSup,'EXECUTING');
    const claimed=await control.transition(claimRequest);await checkReceipt(claimed,'EXECUTING');
    assert.deepEqual(await control.transition(claimRequest),claimed);
    assert.equal((await control.transition(await transition(newCase,afterSup,'EXECUTING'))).status,'ALREADY_CLAIMED');
    assert.equal((await control.transition(await transition(newCase,afterSup,'DONE'))).status,'UNVERIFIED_SYNTHETIC_COMPLETION');
    pass('atomic_execution_claim_and_idempotence');
    pass('supersession_stale_approval_and_reviewer_absence');
    const branch=afterSup.payload.branches.clear, through=Math.max(...branch.map(a=>a.slot));
    const doneRequest=await transition(newCase,afterSup,'DONE',{throughSlot:through,observation:{world:'clear',actions:branch}});
    const beforeDone=await projection(), terminalTx=await operator.connect();
    try{
      await terminalTx.query('BEGIN');
      const pendingDone=await new Coordinator(terminalTx,{...trust,receiptClient:operator}).transition(doneRequest);
      assert.equal(pendingDone.status,'UNCOMMITTED_OR_PENDING');
      await terminalTx.query('ROLLBACK');
    }finally{terminalTx.release()}
    assert.deepEqual(await projection(),beforeDone);
    const done=await control.transition(doneRequest);
    await checkReceipt(done,'DONE');
    assert.equal(done.payload.spent.length>0,true);assert.equal(done.payload.released.length>0,true);
    assert.equal((await projection()).active.length,0);assert.equal((await projection()).spent.length,done.payload.spent.length);
    // A new input can only allocate future capacity and cannot resurrect elapsed reviewer time.
    const afterTime=await control.reserve(await request(e));
    assert.ok(afterTime.status==='HOLD'||afterTime.payload.holds.every(x=>x.slot>through));
    pass('done_explicit_synthetic_observation_spent_time_not_reused');
    // Unknown simulated execution after lease expiry may not re-execute the
    // same immutable evidence revision, even with newly signed authority.
    const u=baseCase('unknown-fixture');u.notice=4;u.drafts[0].reviewBy=4;
    await seed(u);
    const unknown=await control.reserve(await request(u,{leaseSeconds:2}));await checkReceipt(unknown,'RESERVED');
    await checkReceipt(await control.transition(await transition(u,unknown,'EXECUTING')),'EXECUTING');
    await wait(2400);
    await checkReceipt(await control.transition(await transition(u,unknown,'EXPIRED')),'EXPIRED');
    assert.equal((await control.reserve(await request(u))).status,'UNRESOLVED_EXECUTION');
    pass('unknown_execution_no_automatic_reexecution');
    // Compile the declared joint bound before authority, then exercise actual
    // signed admission and the same durable fence/release machinery.
    const uncompiled={...baseCase('tail-durable'),horizon:8,notice:4,
      reviewers:[{id:'alice',skills:['compliance'],available:[]},
        {id:'tail-reviewer',skills:['finance'],available:[2,3,4,5,6,7]}],
      drafts:[{...baseCase().drafts[0],reviewBy:3,correctionBy:7}],
      worlds:[{id:'clear',corrections:{}}]};
    const tail=prepareTailCase(uncompiled,{version:TAIL_POLICY,maxCorrections:{a:2}});
    assert.equal(tail.status,'READY_FOR_SIGNED_APPROVAL');
    assert.notEqual(tail.evidenceHash,hash(uncompiled));
    await seed(tail.case);
    const ts=await snapshot(tail.case.caseId);
    assert.equal((await control.reserve(await request(tail.case,{
      approvals:[signature(uncompiled,ts)]}))).status,'NO_TRUSTED_APPROVAL');
    const beforeTail=await projection();
    const tailRequest=await request(tail.case);
    const reservedTail=await control.reserve(tailRequest);await checkReceipt(reservedTail,'RESERVED');
    const correctionSlots=reservedTail.payload.branches[tail.tailWorld].filter(x=>x.kind==='CORRECT');
    assert.equal(correctionSlots.length,2);
    const duringTail=await projection();
    for(const slot of correctionSlots) {
      assert.ok(reservedTail.payload.fences.some(x=>x.reviewer===slot.reviewer&&x.slot===slot.slot));
      assert.ok(duringTail.active.some(x=>x.reviewer===slot.reviewer&&x.slot===slot.slot));
    }
    const releasedTail=await control.transition(await transition(tail.case,reservedTail,'CANCELLED'));
    await checkReceipt(releasedTail,'CANCELLED');
    assert.equal(releasedTail.payload.released.length,reservedTail.payload.holds.length);
    assert.deepEqual((await projection()).active,beforeTail.active);
    pass('tail_08_signed_joint_capacity_fenced_and_released',{
      evidenceHash:tail.evidenceHash,tailWorld:tail.tailWorld,corrections:correctionSlots,
      held:reservedTail.payload.holds,released:releasedTail.payload.released,
      staleUncompiledApprovalDenied:true});
    const rows=await readRows(),p=await projection(), audit=verifyHistory(rows,p,'receipt-v3',signer.publicKey);
    assert.ok(audit.ok,JSON.stringify(audit));
    for(const row of rows) {
      const issued=p.outbox.find(x=>x.operation_id===row.operation_id);
      assert.equal(Number(issued.issued_at),row.receipt.issuedAt);
      assert.equal(issued.snapshot_version,row.receipt.snapshotVersion);
      assert.ok(verifyHistoricalEnvelope('receipt',row.receipt,trust.receiptKey,Math.floor(Date.now()/1000)).verified);
    }const bogus=structuredClone(rows);bogus[0].document.admitted=['c'];
    assert.equal(verifyHistory(bogus,p,'receipt-v3',signer.publicKey).ok,false);
    await assert.rejects(admin.query("UPDATE portfolio_v3_proof.events SET kind='DONE' WHERE sequence=1"),/immutable research evidence/);
    await assert.rejects(admin.query("UPDATE portfolio_v3_proof.case_revisions SET evidence_hash='abc' WHERE case_id='fixture-a'"),/immutable research evidence/);
    await assert.rejects(operator.query('SELECT * FROM portfolio_v3_proof.events'),/permission denied/);
    const publicConn=await admin.connect();
    await publicConn.query('SET ROLE anon');
    try {
      await assert.rejects(publicConn.query('SELECT * FROM portfolio_v3_proof.events'),/permission denied/);
      await assert.rejects(publicConn.query("SELECT portfolio_v3_proof.snapshot('fixture-a')"),/permission denied/);
      assert.equal((await publicConn.query("SELECT public.proofweave_v3_public_case(NULL) AS x")).rows[0].x.scope,
        'Synthetic fixed read-only research');
      // Actual PostgreSQL read-only RPC under anon role; adapter models the
      // PostgREST transport but all rows and permissions are genuine PG.
      const handler=createHandler({supabaseUrl:'https://fixture.invalid',anonKey:'test-only',
        fetcher:async(_url,opts)=>new Response(JSON.stringify((await publicConn.query(
          'SELECT public.proofweave_v3_public_case($1) AS x',[JSON.parse(opts.body).p_fixture])).rows[0].x))});
      const counts=[];
      for(const fixture of ['multi-review','reviewer-absent','capacity-conflict']) {
        const response=await handler(new Request('https://fixture.invalid/?fixture='+fixture));
        assert.equal(response.status,200);const body=await response.json();
        assert.equal(body.status,'VERIFIED_SERVER_COMPUTE');
        assert.equal(body.computedResultHash,body.storedResultHash);
        counts.push([fixture,body.serverResult.admitted.length,body.receiptHash]);
      }
      pass('actual_postgresql_anon_rpc_and_server_compute',counts);
    } finally{await publicConn.query('RESET ROLE');publicConn.release()}
    pass('append_only_signed_hash_chain_and_least_privilege',audit);
    evidence.databaseVersion=(await admin.query('SELECT version()')).rows[0].version;
    console.log('PROOF_EVIDENCE '+JSON.stringify(evidence));
  } finally {await admin.end();await operator.end()}
});
