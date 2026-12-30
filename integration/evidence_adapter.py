"""Synthetic bitemporal invoice adapter; no external effects or real data."""
from dataclasses import dataclass, asdict
from hashlib import sha256
from collections import defaultdict
import json, sqlite3

KINDS = frozenset({'line','credit'})

def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',',':'),ensure_ascii=False)
def digest(value):
    return sha256(canonical(value).encode()).hexdigest()

@dataclass(frozen=True)
class Event:
    entity: str
    revision: str
    source: str
    effective: int
    recorded: int
    job: str
    kind: str
    cents: int
    deleted: bool=False
    provenance: str=''
    def validate(self):
        if not all(type(x) is str and x for x in (self.entity,self.revision,self.source,self.job)):
            raise ValueError('missing typed identity')
        if self.kind not in KINDS or type(self.effective) is not int or type(self.recorded) is not int:
            raise ValueError('invalid clocks/kind')
        if self.effective<0 or self.recorded<0 or type(self.cents) is not int or self.cents<0:
            raise ValueError('invalid timestamp/amount')
        if type(self.deleted) is not bool or type(self.provenance) is not str: raise ValueError('invalid provenance/deletion')

@dataclass(frozen=True)
class Coverage:
    job: str
    kind: str
    effective_through: int
    recorded_through: int
    complete: bool
    evidence: str
    def covers(self,job,kind,effective,recorded):
        return (self.job==job and self.kind==kind and self.complete is True and bool(self.evidence)
                and self.effective_through>=effective and self.recorded_through>=recorded)

@dataclass(frozen=True)
class Approval:
    job: str
    mode: str
    basis: str
    approved_total: int
    low: int
    high: int
    role: str
    owner: str
    expires: int
    policy: str
    provenance: str

def validate_events(events):
    identities=set(); clock_keys=set();entity_sources={}
    for e in events:
        e.validate()
        a=(e.entity,e.revision); b=(e.entity,e.effective,e.recorded)
        if a in identities or b in clock_keys: raise ValueError('ambiguous event revision/clock')
        identities.add(a);clock_keys.add(b)
        key=(e.source,e.kind)
        if e.entity in entity_sources and entity_sources[e.entity]!=key: raise ValueError('entity source/kind changed')
        entity_sources[e.entity]=key

def active_python(events,effective,recorded):
    best={}
    for e in events:
        if e.effective<=effective and e.recorded<=recorded:
            curr=best.get(e.entity)
            if curr is None or (e.effective,e.recorded)>(curr.effective,curr.recorded):
                best[e.entity]=e
    return best

def active_sql(events,effective,recorded):
    # Independent complete snapshot via SQL, independent of the incremental grouping.
    with sqlite3.connect(':memory:') as db:
        db.execute('create table ev(entity text, effective integer, recorded integer, idx integer)')
        db.executemany('insert into ev values(?,?,?,?)',[(e.entity,e.effective,e.recorded,i) for i,e in enumerate(events)])
        rows=db.execute('''select idx from (
          select idx,row_number() over(partition by entity order by effective desc,recorded desc) as n
          from ev where effective<=? and recorded<=?) where n=1''',(effective,recorded))
        return {events[i].entity:events[i] for (i,) in rows}

def snapshot(visible,job,effective,recorded,coverage,policy):
    selected=sorted((e for e in visible.values() if e.job==job and not e.deleted),key=lambda e:e.entity)
    problems=[]
    reads=[]
    for kind in sorted(KINDS):
        certificates=[c for c in coverage if c.covers(job,kind,effective,recorded)]
        entities=[e for e in selected if e.kind==kind]
        if not certificates: problems.append('missing_scope:'+kind)
        # Predicate identity persists even when no row existed. Cert is separate proof,
        # not basis identity, so unchanged contents and renewed freshness do not invent change.
        reads.append({'predicate':{'job':job,'kind':kind,'effective_cutoff':effective},
                      'matches':[{'entity':e.entity,'revision':e.revision,'source':e.source,
                                  'effective':e.effective,'cents':e.cents,'provenance':e.provenance}
                                 for e in entities],
                      'negative':not entities,'coverage_evidence':sorted({c.evidence for c in certificates})})
    for e in selected:
        if not e.provenance: problems.append('missing_provenance:'+e.entity)
    # Visible tombstones establish removals; missing proof is conservatively unresolved.
    for e in visible.values():
        if e.job==job and e.deleted and not e.provenance: problems.append('missing_tombstone:'+e.entity)
    amount=sum(e.cents if e.kind=='line' else -e.cents for e in selected)
    basis_reads=[{k:v for k,v in r.items() if k!='coverage_evidence'} for r in reads]
    return {'job':job,'clock':{'effective':effective,'recorded':recorded},'policy':policy,
            'status':'UNRESOLVED' if problems else 'VERIFIED',
            'total_cents':amount if not problems else None,'basis':digest({'policy':policy,'reads':basis_reads}) if not problems else None,
            'reads':reads,'reasons':sorted(problems)}

def compare(events,jobs,effective,before_recorded,after_recorded,coverage,policy):
    if not (type(effective) is int and type(before_recorded) is int and type(after_recorded) is int
            and 0<=before_recorded<=after_recorded and effective>=0):
        raise ValueError('invalid query clocks')
    if not policy or not jobs or len(jobs)!=len(set(jobs)): raise ValueError('missing/duplicate scope')
    validate_events(events)
    old=active_python(events,effective,before_recorded)
    new=dict(old)
    # Incremental change maintenance: fold only the newly known event rows.
    for e in events:
        if before_recorded<e.recorded<=after_recorded and e.effective<=effective:
            curr=new.get(e.entity)
            if curr is None or (e.effective,e.recorded)>(curr.effective,curr.recorded):
                new[e.entity]=e
    # SQL reference independently rebuilds old & new snapshots.
    old_ref=active_sql(events,effective,before_recorded)
    new_ref=active_sql(events,effective,after_recorded)
    if old!=old_ref or new!=new_ref: raise AssertionError('independent snapshot divergence')
    changed_entities=sorted(x for x in set(old)|set(new) if old.get(x)!=new.get(x))
    impacted=sorted({v.job for x in changed_entities for v in (old.get(x),new.get(x)) if v is not None})
    # Movement both old/new; if scope omits affected jobs, unknown coverage forces unresolved.
    omitted=sorted(set(impacted)-set(jobs))
    rows=[]
    for j in jobs:
        a=snapshot(old,j,effective,before_recorded,coverage,policy)
        b=snapshot(new,j,effective,after_recorded,coverage,policy)
        if a['status']!='VERIFIED' or b['status']!='VERIFIED' or omitted:
            categor='UNRESOLVED'
        elif a['total_cents']!=b['total_cents']: categor='AMOUNT_CHANGED'
        elif a['basis']!=b['basis']: categor='BASIS_CHANGED'
        else: categor='UNCHANGED'
        rows.append({'job':j,'kind':categor,'before':a,'after':b})
    return {'status':'UNRESOLVED' if omitted or any(r['kind']=='UNRESOLVED' for r in rows) else 'VERIFIED',
            'changed_entities':changed_entities,'impacted_jobs':impacted,'omitted_jobs':omitted,
            'amount_changed':[r['job'] for r in rows if r['kind']=='AMOUNT_CHANGED'],
            'basis_changed':[r['job'] for r in rows if r['kind']=='BASIS_CHANGED'],
            'review_unknown':[r['job'] for r in rows if r['kind']=='UNRESOLVED'],
            'records':rows,'reference':'independent SQLite full snapshot'}

def renew(row,approval,policy,now,deadline,owner_roles,prepare_slots=1):
    if (type(now) is not int or type(deadline) is not int or deadline<now
            or type(prepare_slots) is not int or prepare_slots<1):
        raise ValueError('invalid obligation timing')
    a=row['before'];b=row['after']; reasons=[]
    if row['kind']=='UNRESOLVED' or a['status']!='VERIFIED' or b['status']!='VERIFIED':
        reasons.append('missing_or_unknown_evidence')
    if approval is None:
        reasons.append('approval_missing')
    else:
        if any(type(x) is not int for x in (approval.approved_total,approval.low,approval.high,approval.expires)) or approval.low>approval.high:
            raise ValueError('invalid approval amount bounds or expiry')
        if approval.job!=row['job'] or approval.policy!=policy or b['policy']!=policy or a['policy']!=policy:
            reasons.append('approval_scope_or_policy_changed')
        if (not approval.provenance or not approval.basis or approval.basis!=a['basis']
              or approval.approved_total!=a['total_cents']): reasons.append('approval_not_bound_to_prior_evidence')
        if approval.expires<=now: reasons.append('approval_expired')
        if not approval.owner or approval.role not in owner_roles.get(approval.owner,()):
            reasons.append('owner_missing_or_unauthorised')
        if approval.mode=='version':
            if approval.basis!=b['basis']: reasons.append('version_basis_changed')
        elif approval.mode=='amount':
            if b['total_cents'] is None or not (approval.low<=b['total_cents']<=approval.high):
                reasons.append('amount_outside_approved_range')
        else: reasons.append('unknown_approval_mode')
    if not reasons: return {'disposition':'RETAIN','job':row['job'],'prior_approval':asdict(approval)}
    unknown=any(x in reasons for x in ('missing_or_unknown_evidence','owner_missing_or_unauthorised','approval_missing','unknown_approval_mode','approval_not_bound_to_prior_evidence'))
    return {'disposition':'HOLD_EVIDENCE' if unknown else 'REVIEW_REQUIRED','job':row['job'],
            'obligation':{'id':digest({'job':row['job'],'basis':b['basis'],'policy':policy,'clock':b['clock'],'reasons':reasons}),
                          'trigger':row['kind'],'old_basis':a['basis'],'new_basis':b['basis'],'role':approval.role if approval else None,
                          'owner':approval.owner if approval and approval.role in owner_roles.get(approval.owner,()) else None,
                          'prepare_slots':prepare_slots,'check_slots':1,'release':now,'deadline':deadline,
                          'reasons':reasons,'status':'OUTSTANDING'},
            'prior_approval':asdict(approval) if approval else None,'completed':False}

def run():
    ev=[Event('l1','r1','rates',1,1,'A','line',1000,provenance='sha1'),
        Event('l1','r2','rates',1,3,'A','line',1000,provenance='sha2'),
        Event('l2','r1','work',1,1,'A','line',500,provenance='sha3'),
        Event('l2','r2','work',1,4,'B','line',500,provenance='sha4'),
        Event('cr1','r1','supplier',1,5,'A','credit',100,provenance='sha5'),
        Event('l2','r3','work',1,6,'B','line',0,deleted=True,provenance='sha6')]
    cov=[Coverage(j,k,10,10,True,j+k+'scope') for j in ('A','B') for k in KINDS]
    case=compare(ev,['A','B'],2,2,3,cov,'p1')
    assert case['basis_changed']==['A'] and not case['amount_changed']
    a=case['records'][0]['before']; assert a['total_cents']==1500
    approval=Approval('A','version',a['basis'],1500,1400,1600,'reviewer','U',10,'p1','signed1')
    v=renew(case['records'][0],approval,'p1',3,9,{'U':('reviewer',)})
    assert v['disposition']=='REVIEW_REQUIRED' and 'version_basis_changed' in v['obligation']['reasons']
    m=Approval('A','amount',a['basis'],1500,1400,1600,'reviewer','U',10,'p1','signed1')
    assert renew(case['records'][0],m,'p1',3,9,{'U':('reviewer',)})['disposition']=='RETAIN'
    expired=renew(case['records'][0],m,'p1',11,12,{'U':('reviewer',)})
    assert 'approval_expired' in expired['obligation']['reasons']
    missing=renew(case['records'][0],m,'p1',3,9,{})
    assert missing['disposition']=='HOLD_EVIDENCE'
    moved=compare(ev,['A','B'],2,3,4,cov,'p1')
    assert moved['amount_changed']==['A','B'] and moved['impacted_jobs']==['A','B']
    omitted=compare(ev,['A'],2,3,4,cov,'p1')
    assert omitted['omitted_jobs']==['B'] and omitted['status']=='UNRESOLVED'
    added=compare(ev,['A','B'],2,4,5,cov,'p1')
    neg=[r for r in added['records'][0]['before']['reads'] if r['predicate']['kind']=='credit'][0]
    pos=[r for r in added['records'][0]['after']['reads'] if r['predicate']['kind']=='credit'][0]
    assert neg['negative'] and not pos['negative'] and added['amount_changed']==['A']
    deleted=compare(ev,['A','B'],2,5,6,cov,'p1')
    assert deleted['amount_changed']==['B'] and deleted['records'][1]['after']['total_cents']==0
    unknown=compare(ev,['A','B'],2,2,5,cov[:-1],'p1')
    assert unknown['status']=='UNRESOLVED'
    bad=ev+[Event('cr2','r1','supplier',1,7,'A','credit',1)]
    assert compare(bad,['A','B'],2,5,7,cov,'p1')['review_unknown']==['A']
    for before in range(1,7):
        for after in range(before,7):
            for effective in (0,1,2):
                for entries in (ev,list(reversed(ev))):
                    compare(entries,['A','B'],effective,before,after,cov,'p1')
    for extra in (ev[0],Event('l1','r9','other',1,7,'A','line',1,provenance='x')):
        try: compare(ev+[extra],['A','B'],2,2,7,cov,'p1')
        except ValueError: pass
        else: raise AssertionError('duplicate or changed identity accepted')
    print(json.dumps({'status':'PASS','snapshot_comparisons':126,'same_total_basis_changed':case['basis_changed'],
                     'old_new_cents':[a['total_cents'],case['records'][0]['after']['total_cents']],
                     'version_approval':v['disposition'],'amount_only_approval':'RETAIN',
                     'expired_approval':expired['disposition'],'missing_owner':missing['disposition'],
                     'movement':moved['amount_changed'],'negative_read':[neg['negative'],pos['negative']],
                     'tombstone':deleted['amount_changed'],'missing_coverage':unknown['status'],
                     'unknown_provenance':'UNRESOLVED','omitted_scope':omitted['omitted_jobs']},indent=2))

if __name__=='__main__': run()
