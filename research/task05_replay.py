"""Offline Task 05: paired synthetic event replay, not a native integration.
Reference scheduling is supplied by the embedded, unchanged research kit.
"""
from collections import Counter, defaultdict
from hashlib import sha256
from itertools import product
from pathlib import Path
import json
from study import FAMILIES, subsets, oracle
from signal_test import schedules, brute
from task05_reference import conflict

DRAFTS = 'ABC'
ROOT = Path(__file__).resolve().parent
POLICIES = ('no_hint', 'automatic', 'manual')


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def make_case(family, notice, deadlines):
    return {'version': 1, 'id': f'{family}-{notice}-'+''.join(map(str, deadlines)),
            'group': family, 'notice': notice, 'deadlines': dict(zip(DRAFTS, deadlines)),
            'worlds': sorted(set(FAMILIES[family]) | {''}), 'eligible': DRAFTS,
            'coverage': True, 'source_revision': 'synthetic-v1',
            'policy_revision': 'unit-review-v1', 'roster_revision': 'one-desk-v1'}


def choose(case, policy):
    if policy not in POLICIES or case['coverage'] is not True:
        return None
    n, d, w = case['notice'], case['deadlines'], case['worlds']
    for size in range(len(case['eligible']), -1, -1):
        for names in (a for a in subsets(case['eligible']) if len(a) == size):
            p = schedules(names, w, d, n, '', n, 0)
            if p is not None:
                return dict(staged=names, question='', answer_at=n, cost=0, plan=p)
            if policy == 'no_hint':
                continue
            cost = int(policy == 'manual')
            for q in names:
                for t in range(1+cost, n):
                    p = schedules(names, w, d, n, q, t, cost)
                    if p is not None:
                        return dict(staged=names, question=q, answer_at=t, cost=cost, plan=p)
    return None


def event_trace(case, decision, world):
    """Execute the fixture plan into an append-only list. No live effects."""
    q = decision['question']; at = decision['answer_at']; n = case['notice']
    answer = 'yes' if q and q in world else 'no'
    branch = decision['plan']['branches'][answer]
    ops = decision['plan']['before']+branch['prepare']+branch['after'][world]
    records = []
    def append(slot, kind, **extra):
        data = dict(case=case['id'], world=world, slot=slot, kind=kind,
                    sequence=len(records), previous=records[-1]['digest'] if records else None,
                    case_digest=digest(case), **extra)
        data['digest'] = digest(data); records.append(data)
    append(0, 'reserved', staged=decision['staged'])
    for slot in range(1, max(4,len(ops))+1):
        if q and slot == at:
            append(slot, 'early_answer', answer=answer)
        if slot == n:
            append(slot, 'notice', affected=world)
        op = ops[slot-1] if slot<=len(ops) else 'idle'
        if op == 'idle':
            continue
        if op == 'ask':
            append(slot, 'ask')
        else:
            mode, draft = op.split(' ')
            append(slot, mode, draft=draft)
    append(5, 'closed')
    return records


def verify_events(case, decision, traces):
    """Independently scan actual emitted events, without using solver counts."""
    if case.get('coverage') is not True or not decision:
        return 'UNRESOLVED', ['missing evidence or decision']
    reasons = []; staged = decision.get('staged',''); q = decision.get('question','')
    n = case['notice']; at = decision.get('answer_at'); cost = decision.get('cost')
    if len(set(staged)) != len(staged) or set(staged)-set(case['eligible']):
        return 'BLOCK', ['unauthorised or duplicate draft']
    if cost not in (0,1) or (q and (q not in staged or not 1+cost<=at<n)) or (not q and (cost or at!=n)):
        return 'BLOCK', ['invalid signal contract']
    if set(traces) != set(case['worlds']):
        return 'BLOCK', ['missing or unexpected scenario']
    histories = defaultdict(set)
    for world, events in traces.items():
        prev=None; tick=-1; prepared=set(); checked=set(); occupied=set()
        seen_notice=False; seen_answer=False; ask_count=0; ends=0
        before=[]; until_notice=[]; expected=set(world)&set(staged)
        for i, e in enumerate(events):
            payload={k:v for k,v in e.items() if k!='digest'}
            if (e.get('sequence')!=i or e.get('previous')!=prev or e.get('digest')!=digest(payload)
                or e.get('case_digest')!=digest(case) or e.get('case')!=case['id'] or e.get('world')!=world):
                reasons.append(f'{world}: event chain or case binding')
            prev=e.get('digest'); slot=e.get('slot',-1); kind=e.get('kind')
            if type(slot) is not int or slot<tick or not 0<=slot<=5:
                reasons.append(f'{world}: invalid chronological slot')
            tick=slot
            if kind=='reserved':
                if i!=0 or slot!=0 or e.get('staged')!=staged: reasons.append(f'{world}: reservation mismatch')
            elif kind=='early_answer':
                if not q or slot!=at or seen_answer or e.get('answer')!=('yes' if q in world else 'no'):
                    reasons.append(f'{world}: invalid signal')
                seen_answer=True
            elif kind=='notice':
                if slot!=n or seen_notice or e.get('affected')!=world: reasons.append(f'{world}: invalid notice')
                seen_notice=True
            elif kind in ('ask','prepare','check'):
                if slot in occupied or not 1<=slot<=4: reasons.append(f'{world}: double booking')
                occupied.add(slot)
                if slot<(at if q else n): before.append((slot,kind,e.get('draft')))
                if slot<n: until_notice.append((slot,kind,e.get('draft')))
                if kind=='ask':
                    ask_count+=1
                    if slot!=1: reasons.append(f'{world}: manual query not at slot 1')
                    continue
                draft=e.get('draft')
                if draft not in staged: reasons.append(f'{world}: unauthorised operation');continue
                if kind=='prepare':
                    if draft in prepared or (seen_notice and draft not in expected): reasons.append(f'{world}: unnecessary or repeated preparation')
                    prepared.add(draft)
                else:
                    if not seen_notice or draft not in prepared or draft not in expected or draft in checked or slot>case['deadlines'][draft]:
                        reasons.append(f'{world}: missing basis, deadline or review sequence')
                    checked.add(draft)
            elif kind=='closed':
                ends+=1
                if slot!=5 or i!=len(events)-1: reasons.append(f'{world}: invalid closure')
            else: reasons.append(f'{world}: unknown event kind')
        if not events or events[0].get('kind')!='reserved' or ends!=1 or checked!=expected or not seen_notice or bool(q)!=seen_answer or ask_count!=cost:
            reasons.append(f'{world}: incomplete required history')
        histories['all-prefix'].add(tuple(before))
        histories['until-'+('yes' if q and q in world else 'no')].add(tuple(until_notice))
    if any(len(v)!=1 for v in histories.values()): reasons.append('non-anticipation violation')
    return ('BLOCK',reasons) if reasons else ('PASS',[])


def independent_optimum(case, policy):
    """Exhaustive prefix oracle, independent of the schedule builder."""
    for size in range(len(case['eligible']), -1, -1):
        for names in (a for a in subsets(case['eligible']) if len(a)==size):
            if oracle(names,case['worlds'],case['deadlines'],case['notice']): return size
            if policy=='no_hint': continue
            cost=int(policy=='manual')
            for q in names:
                for slot in range(1+cost,case['notice']):
                    if brute(names,case['worlds'],case['deadlines'],case['notice'],q,slot,cost): return size
    raise AssertionError('zero admission always feasible')


def rebuild_chain(events):
    """Test helper deliberately re-hashes changed fixtures to exercise semantic checks."""
    prior=None
    for i,e in enumerate(events):
        e['sequence']=i; e['previous']=prior
        e['digest']=digest({k:v for k,v in e.items() if k!='digest'})
        prior=e['digest']


def run():
    rows=[]; metrics={p:Counter() for p in POLICIES}; groups={p:defaultdict(Counter) for p in POLICIES}
    for family, notice, ds in product(FAMILIES,range(1,5),product(range(2,5),repeat=3)):
        case=make_case(family,notice,ds)
        row={'case':case,'runs':{}}
        for policy in POLICIES:
            decision=choose(case,policy)
            traces={w:event_trace(case,decision,w) for w in case['worlds']}
            verdict,reasons=verify_events(case,decision,traces)
            if verdict!='PASS': raise AssertionError((case['id'],policy,reasons))
            staged=len(decision['staged']); optimum=independent_optimum(case,policy)
            assert staged==optimum,(case['id'],policy,staged,optimum)
            worst=max(sum(e['kind'] in ('ask','prepare','check') for e in t) for t in traces.values())
            vals={'cases':1,'all_three':int(staged==3),'staged':staged,'holds':3-staged,
                  'empty':int(staged==0),'avoidable_holds':optimum-staged,'synthetic_worst_review_slots':worst,'scenarios':len(traces),'invalid':0,'violations':0}
            metrics[policy].update(vals);groups[policy][family].update(vals)
            row['runs'][policy]={'decision':decision,'traces':traces,'verification':verdict}
        rows.append(row)
    assert len(rows)==432 and [metrics[p]['all_three'] for p in POLICIES]==[100,125,100]
    assert all(set(groups[p])==set(FAMILIES) for p in POLICIES)
    bad=make_case('separate',3,(3,3,3)); decision=choose(bad,'automatic')
    traces={w:event_trace(bad,decision,w) for w in bad['worlds']}
    import copy
    assert verify_events(bad,decision,traces)[0]=='PASS'
    changed=copy.deepcopy(traces); changed['A'][1]['case_digest']='invalid';assert verify_events(bad,decision,changed)[0]=='BLOCK'
    changed=copy.deepcopy(traces); del changed['B'];assert verify_events(bad,decision,changed)[0]=='BLOCK'
    changed=copy.deepcopy(traces); changed['A'].pop(-2);assert verify_events(bad,decision,changed)[0]=='BLOCK'
    changed=copy.deepcopy(traces); changed['A'].insert(2,changed['A'][1]);assert verify_events(bad,decision,changed)[0]=='BLOCK'
    assert verify_events(dict(bad,coverage=False),decision,traces)[0]=='UNRESOLVED'
    assert verify_events(dict(bad,eligible='AB'),decision,traces)[0]=='BLOCK'
    changed=copy.deepcopy(traces); changed['A'].pop(-2); rebuild_chain(changed['A'])
    assert verify_events(bad,decision,changed)[0]=='BLOCK'
    changed=copy.deepcopy(traces); check=next(e for e in changed['A'] if e['kind']=='check')
    check['slot']=2; rebuild_chain(changed['A']); assert verify_events(bad,decision,changed)[0]=='BLOCK'
    changed=copy.deepcopy(traces); ev=next(e for e in changed['A'] if e['kind']=='prepare')
    ev['draft']='Z'; rebuild_chain(changed['A']); assert verify_events(bad,decision,changed)[0]=='BLOCK'
    changed=copy.deepcopy(traces); answer=next(e for e in changed['A'] if e['kind']=='early_answer')
    answer['answer']='no'; rebuild_chain(changed['A']); assert verify_events(bad,decision,changed)[0]=='BLOCK'
    changed=copy.deepcopy(traces); event=next(e for e in changed['A'] if e['kind']=='prepare')
    changed['A'].insert(changed['A'].index(event)+1,copy.deepcopy(event)); rebuild_chain(changed['A'])
    assert verify_events(bad,decision,changed)[0]=='BLOCK'
    assert verify_events(dict(bad,roster_revision='r2'),decision,traces)[0]=='BLOCK'
    core=conflict([tuple(w) for w in bad['worlds']],bad['deadlines'],bad['notice'])
    assert core['verdict']=='INCOMPATIBLE' and len(core['cores'])==1
    report={'scope':'synthetic only; no live models, no customer evidence or native integration',
            'case_count':len(rows),'metrics':metrics,'groups':groups,'negative_controls':12,'independent_optimum_comparisons':1296,
            'conflict':core,'service_floor':None,'release':'INSUFFICIENT_EVIDENCE (operator floor and field inputs not supplied)',
            'paired_replay_digest':digest(rows)}
    (ROOT/'task05-replay-results.json').write_text(json.dumps(report,indent=2)+'\n')
    (ROOT/'task05-paired-traces.json').write_text(json.dumps(rows,separators=(',',':'))+'\n')
    print(json.dumps(report,indent=2))

if __name__=='__main__': run()
