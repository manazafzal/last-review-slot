"""Synthetic correction admission service. No network, real invoices or external writes.
One transactional SQLite calendar; branches reserve conservative slot union.
"""
from pathlib import Path
import hashlib, json, sqlite3, sys
from itertools import combinations
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'research'))
from task05_reference import solve, verify, conflict
from signal_test import schedules
from task05_replay import event_trace,verify_events

SCHEMA_VERSION=1
DRAFTS={'A','B','C'}

def canonical(value):
    return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False)

def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()

def validate_case(case):
    required={'version','case_id','source_revision','policy_revision','roster_revision','coverage','worlds','eligible','deadlines','notice'}
    if not isinstance(case,dict) or not (required<=set(case)<=required|{'signal'}) or type(case['version']) is not int or case['version']!=SCHEMA_VERSION:
        raise ValueError('unsupported case contract')
    for k in ('case_id','source_revision','policy_revision','roster_revision'):
        if not isinstance(case[k],str) or not 1<=len(case[k])<=128: raise ValueError('invalid '+k)
    if type(case['coverage']) is not bool: raise ValueError('unknown coverage must be explicit')
    d=case['deadlines']; n=case['notice']
    if not isinstance(d,dict) or not d or not set(d)<=DRAFTS or any(type(v) is not int or not 1<=v<=4 for v in d.values()): raise ValueError('invalid deadlines')
    if type(n) is not int or n not in range(1,5): raise ValueError('invalid notice')
    e=case['eligible']; w=case['worlds']
    if not isinstance(e,list) or any(not isinstance(x,str) for x in e) or len(set(e))!=len(e) or not set(e)<=set(d): raise ValueError('invalid authority set')
    if not isinstance(w,list) or not w or any(not isinstance(x,list) or any(not isinstance(v,str) for v in x) or len(set(x))!=len(x) or not set(x)<=set(d) for x in w): raise ValueError('invalid worlds')
    if [] not in w or len(set(tuple(sorted(x)) for x in w))!=len(w): raise ValueError('must declare distinct worlds including no change')
    signal=case.get('signal')
    if signal is not None:
        if not isinstance(signal,dict) or set(signal)!={'question','slot','cost','guaranteed','evidence'} or signal['question'] not in d or type(signal['slot']) is not int or not 1<=signal['slot']<=4 or type(signal['cost']) is not int or signal['cost'] not in (0,1) or type(signal['guaranteed']) is not bool or not isinstance(signal['evidence'],str): raise ValueError('invalid signal contract')
        if signal['guaranteed'] and not signal['evidence']: raise ValueError('guarantee requires declared evidence')
    return json.loads(canonical(case))

def verify_signal(case,names,signal):
    if not signal or not signal['guaranteed'] or signal['question'] not in names or not 1+signal['cost']<=signal['slot']<case['notice']: return None
    worlds=[''.join(sorted(w)) for w in case['worlds']]; selected=''.join(names)
    p=schedules(selected,worlds,case['deadlines'],case['notice'],signal['question'],signal['slot'],signal['cost'])
    if p is None: return None
    decision={'staged':selected,'question':signal['question'],'answer_at':signal['slot'],'cost':signal['cost'],'plan':p}
    scenario={'id':case['case_id'],'coverage':True,'worlds':worlds,'eligible':case['eligible'],'deadlines':case['deadlines'],'notice':case['notice'],'source_digest':digest(case)}
    traces={w:event_trace(scenario,decision,w) for w in worlds}; verdict,reasons=verify_events(scenario,decision,traces)
    if verdict!='PASS': raise RuntimeError('signal plan verification failed: '+str(reasons))
    slots=sorted({x['slot'] for trace in traces.values() for x in trace if x['kind'] in ('ask','prepare','check')})
    return {'status':'STAGED','staged':list(names),'held':sorted(set(case['deadlines'])-set(names)),
            'reserved_slots':slots,'conditional_plan':decision,'verified_event_digest':digest(traces),
            'reason':'verified finite conditional plan with declared reliable signal',
            'scope':'synthetic local queue, no invoice sent'}

def plan_case(case,occupied):
    if not case['coverage']: return {'status':'UNRESOLVED','reason':'incomplete provenance','staged':[]}
    eligible=sorted(case['eligible']); worlds=[tuple(sorted(w)) for w in case['worlds']]
    deadlines=case['deadlines']; notice=case['notice']
    for count in range(len(eligible),-1,-1):
        for names in combinations(eligible,count):
            p=solve(worlds,deadlines,notice,occupied=occupied,eligible=names)
            if p is None:
                if not occupied:
                    conditional=verify_signal(case,names,case.get('signal'))
                    if conditional: return conditional
                continue
            if not verify(p,worlds,deadlines,notice,eligible=names,occupied=occupied): raise RuntimeError('independent schedule verification failed')
            slots=sorted({t for t,_,_ in p['shared']}.union(t for _,ops in p['branches'] for t,_,_ in ops))
            return {'status':'STAGED' if names else 'HOLD','staged':list(names),
                    'held':sorted(set(deadlines)-set(names)),'reserved_slots':slots,'plan':p,
                    'reason':'verified finite plan; conservative union across branches' if names else 'no feasible authorised draft',
                    'scope':'synthetic local queue, no invoice sent'}
    raise RuntimeError('empty candidate must be feasible')

class Coordinator:
    def __init__(self,path):
        self.path=str(path)
        with self.connect() as c:
            c.executescript('''PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS calendar (singleton integer PRIMARY KEY CHECK(singleton=1), revision integer NOT NULL, roster text NOT NULL);
INSERT OR IGNORE INTO calendar VALUES(1,0,'one-desk-v1');
CREATE TABLE IF NOT EXISTS evidence (case_id text PRIMARY KEY, case_digest text NOT NULL, payload text NOT NULL);
CREATE TABLE IF NOT EXISTS receipts (operation_id text PRIMARY KEY, request_digest text NOT NULL, result text NOT NULL);
CREATE TABLE IF NOT EXISTS accepted (case_id text PRIMARY KEY, operation_id text UNIQUE NOT NULL REFERENCES receipts(operation_id));
CREATE TABLE IF NOT EXISTS slots (slot integer PRIMARY KEY CHECK(slot BETWEEN 1 AND 4), case_id text NOT NULL, operation_id text NOT NULL REFERENCES receipts(operation_id));
''')
    def connect(self):
        c=sqlite3.connect(self.path,timeout=10,isolation_level=None)
        c.execute('PRAGMA foreign_keys=ON');return c
    def register_evidence(self,case):
        case=validate_case(case);payload=canonical(case); h=digest(case)
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            previous=c.execute('SELECT case_digest FROM evidence WHERE case_id=?',(case['case_id'],)).fetchone()
            if previous and previous[0]!=h:
                if c.execute('SELECT 1 FROM accepted WHERE case_id=?',(case['case_id'],)).fetchone():
                    c.rollback();raise ValueError('staged case requires explicit supersession workflow')
                c.execute('UPDATE evidence SET case_digest=?,payload=? WHERE case_id=?',(h,payload,case['case_id']))
            elif not previous: c.execute('INSERT INTO evidence VALUES(?,?,?)',(case['case_id'],h,payload))
            c.commit();return h
    def snapshot(self):
        with self.connect() as c:
            c.execute('BEGIN')
            rev,roster=c.execute('SELECT revision,roster FROM calendar WHERE singleton=1').fetchone()
            rows=c.execute('SELECT slot,case_id,operation_id FROM slots ORDER BY slot').fetchall()
            c.commit();return {'revision':rev,'roster':roster,'slots':rows}
    def admit(self,operation_id,case_id,case_digest,calendar_revision):
        if not all(isinstance(s,str) and 1<=len(s)<=128 for s in (operation_id,case_id,case_digest)) or type(calendar_revision) is not int or calendar_revision<0:
            raise ValueError('invalid proposal envelope')
        request={'operation_id':operation_id,'case_id':case_id,'case_digest':case_digest,'calendar_revision':calendar_revision}
        h=digest(request)
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            old=c.execute('SELECT request_digest,result FROM receipts WHERE operation_id=?',(operation_id,)).fetchone()
            if old:
                c.commit();return json.loads(old[1]) if old[0]==h else {'status':'CONFLICT','reason':'operation ID bound to another request'}
            rev,roster=c.execute('SELECT revision,roster FROM calendar WHERE singleton=1').fetchone()
            ev=c.execute('SELECT case_digest,payload FROM evidence WHERE case_id=?',(case_id,)).fetchone()
            accepted=c.execute('SELECT operation_id FROM accepted WHERE case_id=?',(case_id,)).fetchone()
            if ev is None or ev[0]!=case_digest: result={'status':'UNRESOLVED','reason':'missing or superseded evidence'}
            elif calendar_revision!=rev: result={'status':'STALE','reason':'calendar revision advanced'}
            elif accepted: result={'status':'ALREADY_STAGED','reason':'case has existing immutable commitment'}
            else:
                case=validate_case(json.loads(ev[1])); occupied=[x[0] for x in c.execute('SELECT slot FROM slots')]
                if case['roster_revision']!=roster: result={'status':'STALE','reason':'roster revision changed'}
                else: result=plan_case(case,occupied)
            result.update(operation_id=operation_id,case_id=case_id,case_digest=case_digest,calendar_before=rev)
            next_rev=rev+1 if result['status']=='STAGED' else rev
            result['calendar_after']=next_rev;result['receipt_digest']=digest(result)
            # Receipt, immutable commitment and conservative capacity reservation are atomic.
            c.execute('INSERT INTO receipts VALUES(?,?,?)',(operation_id,h,canonical(result)))
            if result['status']=='STAGED':
                c.execute('INSERT INTO accepted VALUES(?,?)',(case_id,operation_id))
                for slot in result['reserved_slots']: c.execute('INSERT INTO slots VALUES(?,?,?)',(slot,case_id,operation_id))
                c.execute('UPDATE calendar SET revision=? WHERE singleton=1',(next_rev,))
            c.commit();return json.loads(canonical(result))
    def change_roster(self,expected_revision,new_roster):
        if type(expected_revision) is not int or not isinstance(new_roster,str) or not new_roster: raise ValueError('invalid revision')
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            if c.execute('SELECT 1 FROM slots LIMIT 1').fetchone():
                c.rollback();return False # no silent cancellation of old commitments
            changed=c.execute('UPDATE calendar SET roster=?,revision=revision+1 WHERE singleton=1 AND revision=?',(new_roster,expected_revision)).rowcount
            c.commit();return changed==1
