// Browser-only bounded synthetic example. No external action, no staffing guarantee.
const names = ['A','B','C'];
export const families = {
  separate: ['', 'A', 'B', 'C'], paired: ['', 'AB', 'C'],
  overlap: ['', 'AB', 'BC'], all: ['', 'ABC'], joint: ['', 'A', 'AB', 'B', 'C'],
};
const subset = a => Array.from({length: 1 << a.length}, (_, i)=>a.filter((_,j)=>i&(1<<j)).join(''))
  .sort((x,y)=>x.length-y.length||x.localeCompare(y));
const range=(n)=>Array.from({length:n},(_,i)=>i);
function validate(c) {
  const keys=['family','notice','deadlines','authority','coverage','question','answerAt','cost','guaranteed'];
  if(!c||Object.keys(c).length!==keys.length||keys.some(k=>!(k in c))||!Object.hasOwn(families,c.family)||
    !Number.isInteger(c.notice)||c.notice<1||c.notice>4||!c.deadlines||Object.keys(c.deadlines).length!==3||
    names.some(j=>!Number.isInteger(c.deadlines[j])||c.deadlines[j]<2||c.deadlines[j]>4)||
    !Array.isArray(c.authority)||new Set(c.authority).size!==c.authority.length||c.authority.some(j=>!names.includes(j))||
    typeof c.coverage!=='boolean'||typeof c.guaranteed!=='boolean'||!['',...names].includes(c.question)||
    !Number.isInteger(c.answerAt)||c.answerAt<1||c.answerAt>4||![0,1].includes(c.cost)) throw Error('Invalid example input');
}
function finish(pre, world, selected, deadlines, notice){
  const ops=[];
  for(const j of [...world].filter(k=>selected.includes(k)).sort((a,b)=>deadlines[a]-deadlines[b]||a.localeCompare(b))){
    if(!pre.includes(j))ops.push('prepare '+j);
    ops.push('check '+j);
    if(notice+ops.length-1>deadlines[j])return null;
  }
  return ops;
}
function grouped(worlds,q){
  const result={};for(const w of worlds){const key=q&&w.includes(q)?'yes':'no';(result[key]??=[]).push(w);}return result;
}
function schedule(c, selected, q='', slot=c.notice, cost=0){
  const worlds=families[c.family], groups=grouped(worlds,q), r=c.notice;
  if(q&&(!(slot>=1+cost&&slot<r)||!selected.includes(q)))return null;
  if(!q){slot=r;cost=0;}
  for(const prefix of subset([...selected])){
    if(prefix.length+cost>slot-1)continue;
    const before=[...(cost?['ask']:[]),...[...prefix].map(x=>'prepare '+x)];
    while(before.length<slot-1)before.push('idle');
    const branches={};
    for(const [key,ws] of Object.entries(groups)){
      for(const later of subset([...selected].filter(j=>!prefix.includes(j)))){
        if(later.length>r-slot)continue;
        const after=Object.fromEntries(ws.map(w=>[w,finish(prefix+later,w,selected,c.deadlines,r)]));
        if(Object.values(after).some(v=>v===null))continue;
        const prep=[...[...later].map(x=>'prepare '+x)];while(prep.length<r-slot)prep.push('idle');
        branches[key]={prepare:prep,after};break;
      }
    }
    if(Object.keys(branches).length===Object.keys(groups).length)return {before,branches,question:q,answerAt:slot,cost};
  }
  return null;
}
function verify(c, selected, p){
  if(!p||new Set(selected).size!==selected.length||[...selected].some(j=>!c.authority.includes(j)))return false;
  const worlds=families[c.family], groups=grouped(worlds,p.question);
  if(p.before.length!==p.answerAt-1||Object.keys(p.branches).sort().join()!=Object.keys(groups).sort().join())return false;
  for(const [key,ws] of Object.entries(groups)){
    const branch=p.branches[key];if(branch.prepare.length!==c.notice-p.answerAt||Object.keys(branch.after).sort().join()!=ws.slice().sort().join())return false;
    for(const w of ws){
      const ops=[...p.before,...branch.prepare,...branch.after[w]], expected=[...w].filter(x=>selected.includes(x)).sort();
      const ready=new Set(),checked=new Set();let asks=0;
      for(let i=0;i<ops.length;i++){
        const slot=i+1,op=ops[i];
        if(op==='idle')continue;
        if(op==='ask'){asks++;if(slot!==1)return false;continue;}
        const [mode,j]=op.split(' ');if(!selected.includes(j)||slot>4)return false;
        if(mode==='prepare'){if(ready.has(j)||(slot>=c.notice&&!expected.includes(j)))return false;ready.add(j);}
        else if(mode==='check'){if(slot<c.notice||!ready.has(j)||checked.has(j)||!expected.includes(j)||slot>c.deadlines[j])return false;checked.add(j);}
        else return false;
      }
      if(asks!==p.cost||[...checked].sort().join()!=expected.join())return false;
    }
  }
  return true;
}
export function decide(c){
  validate(c);
  if(!c.coverage)return {verdict:'UNRESOLVED',staged:[],held:names,reason:'Source coverage is missing. No draft can be staged.',plan:null,verified:false};
  for(let n=c.authority.length;n>=0;n--){
    for(const selected of subset([...c.authority].sort()).filter(s=>s.length===n)){
      let p=schedule(c,selected);let signal=false;
      if(!p&&c.question&&c.guaranteed){p=schedule(c,selected,c.question,c.answerAt,c.cost);signal=!!p;}
      if(!p)continue;
      if(!verify(c,selected,p))throw Error('Planner output failed independent verification');
      return {verdict:selected?'STAGED':'HOLD',staged:[...selected],held:names.filter(j=>!selected.includes(j)),
        reason:signal?'A guaranteed early answer permits a shared conditional schedule.':selected?'Every declared outcome fits the same pre-notice preparation.':'No authorised draft fits the declared scenario family.',
        plan:p,verified:true,scope:'synthetic unit-slot model, no external effect'};
    }
  }
  throw Error('Empty admission should always be feasible');
}
export function evaluateGrid(){
  let counts={base:0,automatic:0,manual:0},n=0;
  for(const family of ['separate','paired','overlap','all'])for(let notice=1;notice<=4;notice++)
  for(const A of [2,3,4])for(const B of [2,3,4])for(const C of [2,3,4]){
    const c={family,notice,deadlines:{A,B,C},authority:names,coverage:true,question:'',answerAt:notice,cost:0,guaranteed:false};
    const base=decide(c).staged.length===3;let auto=base,manual=base;
    for(const q of names)for(let t=1;t<notice;t++){
      auto||=decide({...c,question:q,answerAt:t,guaranteed:true}).staged.length===3;
      if(t>=2)manual||=decide({...c,question:q,answerAt:t,guaranteed:true,cost:1}).staged.length===3;
    }
    counts.base+=+base;counts.automatic+=+auto;counts.manual+=+manual;n++;
  }
  return {cases:n,...counts};
}
