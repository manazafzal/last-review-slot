import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {canonical} from '../engine/solver.mjs';
import {signEnvelope,verifyEnvelope,verifyHistoricalEnvelope,parseCanonicalEnvelope} from '../engine/signatures.mjs';
const key=generateKeyPairSync('ed25519'), meta={issuedAt:1200,snapshotVersion:'key-registry-v1'};
const record={...key,keyId:'key-a',snapshotVersion:meta.snapshotVersion,notBefore:1000,notAfter:1500,revokedAt:null};
test('strict canonical UTF8 bytes, domain separation and byte alteration',()=>{
 const result=signEnvelope('receipt',{scope:'synthetic',n:10,valid:true},record.keyId,key.privateKey,meta);
 const wire=canonical(result);
 assert.deepEqual(parseCanonicalEnvelope(wire),result);
 assert.ok(verifyEnvelope('receipt',wire,record.keyId,key.publicKey));
 assert.equal(verifyEnvelope('approval',wire,record.keyId,key.publicKey),false);
 assert.equal(verifyEnvelope('receipt',wire.replace('"n":10','"n":11'),record.keyId,key.publicKey),false);
 assert.equal(verifyEnvelope('receipt',wire.replace('"n":10','"n":10,"n":10'),record.keyId,key.publicKey),false);
 assert.equal(verifyEnvelope('receipt',' '+wire,record.keyId,key.publicKey),false);
 assert.equal(verifyEnvelope('receipt',{...result,snapshotVersion:'other'},record.keyId,key.publicKey),false);
 assert.equal(verifyEnvelope('receipt',{...result,payloadBytes:result.payloadBytes.slice(1)},record.keyId,key.publicKey),false);
 for(const x of [-0,1.1,Number.MAX_SAFE_INTEGER+1,NaN,'é','a\n'])assert.throws(()=>canonical({x}));
});
test('key validity windows and trusted historical snapshot distinguish invalid-at-signing',()=>{
 const e=signEnvelope('receipt',{scope:'synthetic'},record.keyId,key.privateKey,meta);
 assert.equal(verifyHistoricalEnvelope('receipt',e,record,1300).status,'VERIFIED_CURRENT');
 assert.equal(verifyHistoricalEnvelope('receipt',e,record,1600).status,'VERIFIED_HISTORICAL_KEY');
 assert.equal(verifyHistoricalEnvelope('receipt',e,{...record,revokedAt:1250},1300).status,'VERIFIED_HISTORICAL_KEY');
 assert.equal(verifyHistoricalEnvelope('receipt',e,{...record,revokedAt:1199},1300).status,'INVALID_AT_SIGNING');
 assert.equal(verifyHistoricalEnvelope('receipt',e,{...record,snapshotVersion:'wrong'},1300).status,'INVALID_AT_SIGNING');
 assert.equal(verifyHistoricalEnvelope('receipt',e,{...record,notBefore:1210},1300).status,'INVALID_AT_SIGNING');
});
