// One offline fixture signing event; private key is never saved. Re-running
// produces a new curated key/public seed and requires deliberate re-publication.
import {generateKeyPairSync,createHash} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
import {hash,solve,verify,canonical} from './solver.mjs';
import {multiCase} from './fixtures.mjs';
import {signEnvelope} from './signatures.mjs';
const root=new URL('../',import.meta.url);
const dbLog=readFileSync(new URL('evidence/postgres-protocol.log',root));
const oracleLog=readFileSync(new URL('evidence/oracle-and-signature.log',root));
const dbHash=createHash('sha256').update(dbLog).digest('hex');
const oracleHash=createHash('sha256').update(oracleLog).digest('hex');
const key=generateKeyPairSync('ed25519'),now=Math.floor(Date.now()/1000);
const publicKey=key.publicKey.export({type:'spki',format:'pem'});
const publicKeyFingerprint=createHash('sha256').update(key.publicKey.export({type:'spki',format:'der'})).digest('hex');
const record={keyId:'proofweave-curated-v3',snapshotVersion:'proofweave-curated-registry-v1',
  notBefore:now-60,notAfter:now+31536000,revokedAt:null,publicKey,publicKeyFingerprint};
const multi=multiCase();
const cases=[multi,{...multi,caseId:'reviewer-absent',
 reviewers:multi.reviewers.map(x=>x.id==='bob'?{...x,available:[]}:x)},
 {...multi,caseId:'capacity-conflict',reserved:[{reviewer:'bob',slot:3},{reviewer:'bob',slot:4}]}];
const rows=cases.map(c=>{
 const result=solve(c);if(!result.branches||!verify(c,result).ok)throw Error('Unverified curated case');
 const payload={fixtureId:c.caseId,case:c,caseHash:hash(c),result,resultHash:hash(result),
  evidenceHashes:{postgresLifecycleLog:dbHash,independentOracleLog:oracleHash},
  scope:'Signed synthetic fixture result, not a customer approval or completed work'};
 const receipt=signEnvelope('fixture',payload,record.keyId,key.privateKey,{issuedAt:now,snapshotVersion:record.snapshotVersion});
 return {fixtureId:c.caseId,receipt,receiptHash:hash(receipt)};
});
writeFileSync(new URL('supabase/functions/proofweave-v3/curated-key.mjs',root),'export const trustedCuratedKey='+JSON.stringify(record,null,2)+';\n');
writeFileSync(new URL('evidence/curated-fixtures.json',root),JSON.stringify({key:record,rows},null,2)+'\n');
const esc=s=>"'"+s.replaceAll("'","''")+"'";
const sql='-- Frozen signed public synthetic fixtures. No operator data or private key.\nBEGIN;\n'+rows.map(r=>
 'INSERT INTO portfolio_v3_proof.curated(fixture_id,evidence) VALUES ('+esc(r.fixtureId)+','+esc(canonical(r))+'::jsonb);').join('\n')+'\nCOMMIT;\n';
writeFileSync(new URL('db/002_curated_fixtures.sql',root),sql);
console.log(JSON.stringify({keyId:record.keyId,publicKeyFingerprint,fixtures:rows.map(r=>({id:r.fixtureId,admitted:r.receipt.payload.result.admitted,caseHash:r.receipt.payload.caseHash,receiptHash:r.receiptHash}))}));
