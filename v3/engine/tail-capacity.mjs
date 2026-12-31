// Trusted intake for bounded correction uncertainty. No inferred probabilities.
import {canonical,hash,solve,validate,verify} from './solver.mjs';

export const TAIL_POLICY='joint-correction-upper-bound-v1';
const TAIL_WORLD='tail-capacity';
const withheld=reason=>({status:'COMPUTE_WITHHELD',reason,case:null,admitted:[]});
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  [Object.prototype,null].includes(Object.getPrototypeOf(value));

// Compile before approvals: the resulting world's obligations become part of the
// immutable case/evidence hash signed by each reviewer. Legacy cases bypass this
// explicitly opt-in preparation (they retain their declared-world-only scope).
export function prepareTailCase(input,policy) {
  const source=validate(input);
  canonical(source);
  if(!plain(policy)||Object.keys(policy).sort().join('|')!=='maxCorrections|version'||
     policy.version!==TAIL_POLICY||!plain(policy.maxCorrections))return withheld('TAIL_POLICY_REQUIRED');
  // Canonical input prevents coercion, fractional numbers, Unicode keys and
  // unsupported values before any plan can be produced.
  try{canonical(policy)}catch{return withheld('TAIL_BOUND_INVALID')}
  const maxima=policy.maxCorrections;
  const expected=source.drafts.map(d=>d.id).sort();
  if(Object.keys(maxima).sort().join('|')!==expected.join('|')||
     expected.some(id=>maxima[id]===null))return withheld('TAIL_BOUND_UNKNOWN');
  if(expected.some(id=>!Number.isInteger(maxima[id])||maxima[id]<0))
    return withheld('TAIL_BOUND_INVALID');
  if(expected.some(id=>maxima[id]>2))return withheld('TAIL_BOUND_OUTSIDE_SOLVER');
  if(source.worlds.some(w=>expected.some(id=>(w.corrections[id]??0)>maxima[id])))
    return withheld('TAIL_BOUND_CONTRADICTS_DECLARED_WORLD');
  if(source.worlds.some(w=>w.id===TAIL_WORLD))return withheld('TAIL_WORLD_ID_RESERVED');

  // Make every draft's maximum jointly possible, not one-at-a-time. A
  // lower-demand realization is covered by discarding unnecessary correction
  // actions after reveal. This is a conservative adversarial envelope, not a
  // quantile estimate. Capacity slots are reserved by the exact solver's union.
  const corrections=Object.fromEntries(expected.filter(id=>maxima[id]>0)
    .map(id=>[id,maxima[id]]));
  const existing=source.worlds.find(w=>canonical(w.corrections)===canonical(corrections));
  if(!existing&&source.worlds.length>=8)return withheld('TAIL_WORLD_OUTSIDE_SOLVER');
  const tailWorld=existing?.id??TAIL_WORLD;
  const compiled=validate({...source,worlds:existing?source.worlds:
    [...source.worlds,{id:tailWorld,corrections}]});
  return {status:'READY_FOR_SIGNED_APPROVAL',case:compiled,inputHash:hash(source),
    evidenceHash:hash(compiled),policyHash:hash(policy),tailWorld,maxCorrections:structuredClone(maxima)};
}

// Preview is never authorization. A write still requires the durable coordinator
// to read the compiled immutable case and verify fresh signed authority.
export function previewTailCapacity(input,policy,limit=1250000,maxMs=2000) {
  const prepared=prepareTailCase(input,policy);
  if(prepared.status!=='READY_FOR_SIGNED_APPROVAL')return prepared;
  const plan=solve(prepared.case,limit,maxMs);
  if(plan.status==='COMPUTE_WITHHELD')return withheld(plan.reason);
  if(!verify(prepared.case,plan).ok)throw Error('Tail plan failed independent verification');
  const obligations={};
  for(const id of plan.admitted) {
    const corrections=plan.branches[prepared.tailWorld].filter(a=>a.draft===id&&a.kind==='CORRECT');
    if(corrections.length!==prepared.maxCorrections[id])
      throw Error('Tail obligation missing from verified plan');
    obligations[id]=corrections.length;
  }
  return {...prepared,status:plan.status,admitted:plan.admitted,plan,tailObligations:obligations};
}
