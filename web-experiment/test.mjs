import {test} from 'node:test';import assert from 'node:assert/strict';import {decide,evaluateGrid} from './planner.mjs';
const c={family:'separate',notice:3,deadlines:{A:3,B:3,C:3},authority:['A','B','C'],coverage:true,question:'A',answerAt:2,cost:0,guaranteed:true};
test('Reliable early answer admits all three',()=>assert.deepEqual(decide(c).staged,['A','B','C']));
test('Manual answer costs a slot',()=>assert.equal(decide({...c,cost:1}).staged.length,2));
test('Unguaranteed answer uses conservative schedule',()=>assert.equal(decide({...c,guaranteed:false}).staged.length,2));
test('Authority precedes scheduling',()=>assert.deepEqual(decide({...c,authority:['A','C']}).staged,['A','C']));
test('Missing source coverage is unresolved',()=>assert.equal(decide({...c,coverage:false}).verdict,'UNRESOLVED'));
test('Invalid typed contract fails closed',()=>assert.throws(()=>decide({...c,notice:true})));
test('Finite grid agrees exactly with independent Python counts',()=>assert.deepEqual(evaluateGrid(),{cases:432,base:100,automatic:125,manual:100}));
