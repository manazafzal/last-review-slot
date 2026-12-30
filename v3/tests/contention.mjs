// Isolate calendar acquisition cost using the production row and lock clause.
// This microbenchmark excludes planning, signing, and durable allocation.
import pg from 'pg';
import assert from 'node:assert/strict';
const pool=new pg.Pool({connectionString:process.env.PROOF_ADMIN,max:16});
try {
 for(const n of [1,4,16]){
  const clients=await Promise.all(Array.from({length:n},()=>pool.connect()));
  const lock=[],total=[];
  const start=performance.now();
  try{
   await Promise.all(clients.map(async db=>{
    for(let i=0;i<64/n;i++){
     const t=performance.now();
     await db.query('BEGIN');
     const from=performance.now();
     const r=await db.query('SELECT revision FROM portfolio_v3_proof.calendar WHERE singleton FOR UPDATE');
     lock.push(performance.now()-from);
     assert.equal(r.rowCount,1);
     await db.query('COMMIT');
     total.push(performance.now()-t);
    }
   }));
  }finally{clients.forEach(db=>db.release())}
  const elapsed=performance.now()-start;
  const stats=xs=>{xs.sort((a,b)=>a-b);return {p50:xs[31],p95:xs[60],samples:xs}};
  assert.equal(total.length,64);
  console.log('LOCK',JSON.stringify({clients:n,tps:64000/elapsed,lockQueryMs:stats(lock),transactionMs:stats(total)}));
 }
}finally{await pool.end()}
