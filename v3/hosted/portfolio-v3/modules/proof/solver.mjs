// Bounded exact robust admission; synthetic reviewer-capacity research only.
import { createHash } from 'node:crypto';
export const SCOPE = 'Synthetic reviewer capacity; no real decisions or external actions';
const id = /^[a-z][a-z0-9_-]{0,31}$/;
const integer = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const fail = (s) => { throw new TypeError(s); };
const uniq = (xs) => new Set(xs).size === xs.length;
const order = (a,b) => a<b?-1:a>b?1:0;
const validId = x=>typeof x==='string'&&id.test(x);
// Restricted canonical JSON domain: ASCII printable strings/keys, safe integers,
// booleans, null, arrays and plain objects. Reject -0, floats, unsafe integers,
// Unicode/control characters and objects outside the data grammar.
export function canonical(x) {
  if(x===null||typeof x==='boolean')return JSON.stringify(x);
  if(typeof x==='number') {
    if(!Number.isSafeInteger(x)||Object.is(x,-0))fail('Noncanonical number');
    return JSON.stringify(x);
  }
  if(typeof x==='string') {
    if(!/^[\x20-\x7e]*$/.test(x))fail('Noncanonical string');
    return JSON.stringify(x);
  }
  if(Array.isArray(x)) {
    const entries=Object.keys(x);
    if(entries.length!==x.length||Reflect.ownKeys(x).length!==x.length+1||
      entries.some((name,index)=>name!==String(index)))fail('Sparse or noncanonical array');
    return '[' + x.map(canonical).join(',') + ']';
  }
  if(x && typeof x==='object' && (Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null)) {
    if(Reflect.ownKeys(x).length!==Object.keys(x).length)fail('Noncanonical object keys');
    return '{' + Object.keys(x).sort(order).map(k => canonical(k)+':'+canonical(x[k])).join(',') + '}';
  }
  fail('Unsupported canonical type');
}
export function hash(x) { return createHash('sha256').update(canonical(x)).digest('hex'); }
function exactKeys(x, fields) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  return Object.keys(x).sort().join('|') === [...fields].sort().join('|');
}
export function validate(input) {
  if (!exactKeys(input,['caseId','revision','horizon','notice','reviewers','drafts','worlds','reserved'])) {
    fail('Invalid immutable case shape');
  }
  const {caseId,revision,horizon,notice,reviewers,drafts,worlds,reserved} = input;
  if (!validId(caseId) || !integer(revision,1,1000000) || !integer(horizon,2,8) ||
    !integer(notice,1,horizon-1)) fail('Invalid case identity or calendar');
  if (!Array.isArray(reviewers) || !reviewers.length || reviewers.length>3 ||
    !uniq(reviewers.map(r=>r.id))) fail('One to three distinct reviewers required');
  for (const r of reviewers) {
    if (!exactKeys(r,['id','skills','available']) || !validId(r.id) ||
      !Array.isArray(r.skills) || !r.skills.length || r.skills.length>4 ||
      !uniq(r.skills) || r.skills.some(s=>!validId(s)) ||
      !Array.isArray(r.available) || !uniq(r.available) ||
      r.available.some(s=>!integer(s,0,horizon-1))) fail('Invalid reviewer skills or availability');
  }
  if (!Array.isArray(drafts) || !drafts.length || drafts.length>4 ||
    !uniq(drafts.map(d=>d.id))) fail('One to four distinct drafts required');
  for (const d of drafts) {
    if (!exactKeys(d,['id','skill','correctionSkill','reviewBy','correctionBy','priority','authority']) ||
      !validId(d.id) || !validId(d.skill) || !validId(d.correctionSkill) ||
      !integer(d.reviewBy,0,horizon-1) || !integer(d.correctionBy,notice,horizon-1) ||
      !integer(d.priority,1,10) || !['ALLOW','HOLD'].includes(d.authority)) fail('Invalid draft');
  }
  if (!Array.isArray(worlds) || !worlds.length || worlds.length>8 ||
    !uniq(worlds.map(w=>w.id))) fail('One to eight distinct worlds required');
  for (const w of worlds) {
    if (!exactKeys(w,['id','corrections']) || !validId(w.id) ||
      !w.corrections || typeof w.corrections !== 'object' || Array.isArray(w.corrections)) {
      fail('Invalid correction world');
    }
    for (const [d,n] of Object.entries(w.corrections)) {
      if (!drafts.some(x=>x.id===d) || !integer(n,1,2)) fail('Invalid correction obligation');
    }
  }
  if (!Array.isArray(reserved) || reserved.length>24 ||
    !uniq(reserved.map(x=>x.reviewer+'@'+x.slot))) fail('Invalid existing reservations');
  for (const r of reserved) {
    if (!exactKeys(r,['reviewer','slot']) || !reviewers.some(x=>x.id===r.reviewer &&
      x.available.includes(r.slot))) fail('Reservation outside available roster');
  }
  return structuredClone(input);
}
const key = (r,s) => r+'@'+s;
const cmpSlot = (a,b) => a.slot-b.slot || order(a.reviewer,b.reviewer);
class SearchBound extends Error {
  constructor(reason) { super(reason); this.reason=reason; }
}
function checkWall(budget) {
  if (performance.now() >= budget.deadline) throw new SearchBound('TIME_BUDGET');
}
function visitNode(budget) {
  checkWall(budget);
  if (++budget.nodes>budget.limit) throw new SearchBound('SEARCH_BUDGET');
}
const unavailable = reason=>({status:'COMPUTE_WITHHELD',reason,admitted:[],scope:SCOPE});
function cells(c) {
  const used = new Set(c.reserved.map(r=>key(r.reviewer,r.slot)));
  return c.reviewers.flatMap(r=>r.available.map(slot=>({reviewer:r.id,slot,skills:r.skills})))
    .filter(x=>!used.has(key(x.reviewer,x.slot))).sort(cmpSlot);
}
function action(draft,kind,cell) {
  return {draft,kind,reviewer:cell.reviewer,slot:cell.slot};
}
function prefixSearch(c,selected,budget) {
  const all = cells(c), pre = all.filter(x=>x.slot<c.notice), post = all.filter(x=>x.slot>=c.notice);
  // A four-draft case creates the largest subset search. Necessary capacity
  // bounds discard impossible subsets before branching; these cannot discard
  // a feasible plan. Keep the frozen three-draft curated trace unchanged.
  if(c.drafts.length===4) for(const w of c.worlds) {
    const demand=selected.reduce((n,d)=>n+(w.corrections[d.id]||0),0);
    if(demand>post.length||demand+selected.length>all.length)return null;
    const correctionSkills=new Set(selected.map(d=>d.correctionSkill));
    for(const skill of correctionSkills) {
      const required=selected.filter(d=>d.correctionSkill===skill)
        .reduce((n,d)=>n+(w.corrections[d.id]||0),0);
      if(required>post.filter(cell=>cell.skills.includes(skill)).length)return null;
    }
  }
  const done = new Map(); const prefix=[]; const chosen = [...selected].sort((a,b)=>order(a.id,b.id));
  // Post-reveal search fills cells chronologically. Requirements are per-world; no speculative repairs.
  const branch = (w) => {
    const base = new Map(done), repair = new Map(), trace=[];
    const haveAll = () => chosen.every(d=>base.has(d.id) &&
      (repair.get(d.id)||0)===(w.corrections[d.id]||0));
    function walk(i) {
      visitNode(budget);
      if (haveAll()) return [...trace];
      if (i===post.length) return null;
      const t = post[i];
      // Prune mandatory deadlines that have already elapsed.
      if (chosen.some(d=>!base.has(d.id)&&t.slot>d.reviewBy ||
        (repair.get(d.id)||0)<(w.corrections[d.id]||0)&&t.slot>d.correctionBy)) return null;
      for (const d of chosen) {
        if (!base.has(d.id) && t.slot<=d.reviewBy && t.skills.includes(d.skill)) {
          base.set(d.id,t.slot); trace.push(action(d.id,'REVIEW',t));
          const found=walk(i+1); if(found) return found;
          trace.pop(); base.delete(d.id);
        }
        const n=repair.get(d.id)||0;
        if (base.has(d.id)&&base.get(d.id)<t.slot&&n<(w.corrections[d.id]||0) &&
          t.slot<=d.correctionBy&&t.skills.includes(d.correctionSkill)) {
          repair.set(d.id,n+1); trace.push(action(d.id,'CORRECT',t));
          const found=walk(i+1); if(found) return found;
          trace.pop(); repair.set(d.id,n);
        }
      }
      return walk(i+1);
    }
    return walk(0);
  };
  function search(i) {
    visitNode(budget);
    if (i===pre.length) {
      if (chosen.some(d=>!done.has(d.id)&&d.reviewBy<c.notice)) return null;
      const branches={};
      for (const w of c.worlds) {
        const suffix=branch(w); if(!suffix) return null;
        branches[w.id]=[...prefix,...suffix];
      }
      return branches;
    }
    const t=pre[i];
    if(chosen.some(d=>!done.has(d.id)&&t.slot>d.reviewBy)) return null;
    for (const d of chosen) if (!done.has(d.id)&&t.slot<=d.reviewBy&&t.skills.includes(d.skill)) {
      done.set(d.id,t.slot);prefix.push(action(d.id,'REVIEW',t));
      const found=search(i+1); if(found) return found;
      prefix.pop();done.delete(d.id);
    }
    return search(i+1);
  }
  return search(0);
}
function preference(a,b) {
  return b.length-a.length || b.reduce((s,d)=>s+d.priority,0)-a.reduce((s,d)=>s+d.priority,0)
    || order(a.map(x=>x.id).join(','),b.map(x=>x.id).join(','));
}
function allSubsets(ds) {
  const out=[];
  for(let m=0;m<1<<ds.length;m++) out.push(ds.filter((_,i)=>m&(1<<i)));
  return out.sort(preference);
}
function unionOf(branches) {
  const held = new Map();
  for (const actions of Object.values(branches)) for (const a of actions) {
    held.set(key(a.reviewer,a.slot),{reviewer:a.reviewer,slot:a.slot});
  }
  return [...held.values()].sort(cmpSlot);
}
// Independent policy validator used prior to reservation. Does not assume solver correctness.
export function verify(c0,result) {
  const c=validate(c0), errors=[];
  if(!result||typeof result!=='object'||!Array.isArray(result.admitted)) {
    return {ok:false,errors:['Invalid plan']};
  }
  if(result.caseId!==c.caseId||result.revision!==c.revision||result.inputHash!==hash(c)) {
    errors.push('Plan does not match current case evidence');
  }
  try { canonical(result); }
  catch { return {ok:false,errors:[...errors,'Noncanonical plan']}; }
  if(!Array.isArray(result.holds))return {ok:false,errors:[...errors,'Missing reservation union']};
  const selected=new Set(result.admitted);
  const expectedStatus=selected.size===c.drafts.length?'ADMIT_ALL':selected.size?'PARTIAL':'HOLD';
  if(result.status!==expectedStatus)errors.push('Admission status mismatch');
  const rejected=c.drafts.filter(d=>!selected.has(d.id));
  const held=result.held;
  if(!Array.isArray(held)||held.length!==rejected.length||rejected.some(d=>
    held.filter(h=>h?.draft===d.id).length!==1))errors.push('Held draft list mismatch');
  if(!Array.isArray(result.admitted)||selected.size!==result.admitted.length) errors.push('Bad admission list');
  if([...selected].some(x=>!c.drafts.some(d=>d.id===x&&d.authority==='ALLOW'))) errors.push('No authority');
  const roster=new Map(c.reviewers.map(r=>[r.id,r]));
  const old=new Set(c.reserved.map(x=>key(x.reviewer,x.slot)));
  const worldIds=c.worlds.map(w=>w.id).sort();
  if(!result.branches||typeof result.branches!=='object'||Array.isArray(result.branches)||
    Object.keys(result.branches).sort().join('|')!==worldIds.join('|')) {
    return {ok:false,errors:[...errors,'Missing or additional correction worlds']};
  }
  let common;
  for(const w of c.worlds) {
    const events=result.branches[w.id];
    if(!Array.isArray(events)||events.some(a=>!exactKeys(a,['draft','kind','reviewer','slot'])||
      !validId(a.draft)||!validId(a.reviewer)||!integer(a.slot,0,c.horizon-1)||
      !['REVIEW','CORRECT'].includes(a.kind)))return {ok:false,errors:[...errors,'Bad branch']};
    const uses=new Set(), base=new Map(), corrections=new Map();
    const sorted=[...events].sort(cmpSlot);
    if(canonical(events)!==canonical(sorted)) errors.push('Nonchronological branch');
    const prefix=canonical(events.filter(a=>a.slot<c.notice));
    if(common===undefined) common=prefix; else if(common!==prefix) errors.push('Anticipation before reveal');
    for(const a of events) {
      const d=c.drafts.find(x=>x.id===a.draft), r=roster.get(a.reviewer);
      if(!exactKeys(a,['draft','kind','reviewer','slot']) || !d || !selected.has(d.id) ||
        !r || !r.available.includes(a.slot) || old.has(key(a.reviewer,a.slot)) ||
        uses.has(key(a.reviewer,a.slot))) { errors.push('Illegal or overlapping reviewer slot'); continue; }
      uses.add(key(a.reviewer,a.slot));
      if(a.kind==='REVIEW') {
        if(base.has(d.id)||a.slot>d.reviewBy||!r.skills.includes(d.skill)) errors.push('Invalid review');
        base.set(d.id,a.slot);
      } else if(a.kind==='CORRECT') {
        if(a.slot<c.notice||!base.has(d.id)||base.get(d.id)>=a.slot||
          a.slot>d.correctionBy||!r.skills.includes(d.correctionSkill)) errors.push('Invalid correction');
        corrections.set(d.id,(corrections.get(d.id)||0)+1);
      } else errors.push('Unknown action');
    }
    for(const d of c.drafts.filter(x=>selected.has(x.id))) {
      if(!base.has(d.id)||(corrections.get(d.id)||0)!==(w.corrections[d.id]||0)) errors.push('Unmet obligation');
    }
  }
  if(canonical(unionOf(result.branches))!==canonical(result.holds)) errors.push('Reservation union mismatch');
  return {ok:errors.length===0,errors:[...new Set(errors)]};
}
export function solve(c0,limit=1250000,maxMs=2000) {
  if(!Number.isSafeInteger(limit)||limit<1||!Number.isFinite(maxMs)||maxMs<0)fail('Invalid search budget');
  const c=validate(c0), eligible=c.drafts.filter(d=>d.authority==='ALLOW').sort((a,b)=>order(a.id,b.id));
  const budget={nodes:0,limit,deadline:performance.now()+maxMs}; let selected=[], branches={}; let searched=0;
  try {
    checkWall(budget);
    for(const subset of allSubsets(eligible)) {
      searched++;
      const found=prefixSearch(c,subset,budget);
      if(found) {selected=subset;branches=found;break;}
    }
  } catch(e) {
    if(e instanceof SearchBound) return unavailable(e.reason);
    throw e;
  }
  const admitted=selected.map(d=>d.id), held=[];
  for(const d of c.drafts) if(!admitted.includes(d.id)) {
    if(d.authority!=='ALLOW') {held.push({draft:d.id,reason:'AUTHORITY_HOLD'});continue;}
    // Individual feasibility separates absence/skill obstruction from shared contention.
    let alone;
    try { alone=prefixSearch(c,[d],budget); } catch(e) {
      if(!(e instanceof SearchBound))throw e;
      if(e.reason==='TIME_BUDGET')return unavailable(e.reason);
      alone=undefined;
    }
    held.push({draft:d.id,reason:alone===null?'NO_FEASIBLE_INDIVIDUAL_PLAN':
      alone===undefined?'EXACT_EXPLANATION_BUDGET':'ROBUST_CAPACITY_CONTENTION'});
  }
  const result={status:admitted.length===c.drafts.length?'ADMIT_ALL':
    admitted.length?'PARTIAL':'HOLD',scope:SCOPE,caseId:c.caseId,revision:c.revision,
    inputHash:hash(c),admitted,held,branches,holds:unionOf(branches),searchedSubsets:searched,nodes:budget.nodes};
  const checked=verify(c,result);
  if(!checked.ok) throw Error('Independent verifier rejected plan: '+checked.errors.join(','));
  if(performance.now()>=budget.deadline)return unavailable('TIME_BUDGET');
  return result;
}
