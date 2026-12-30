from pathlib import Path
import sys,json
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'enterprise-ai-systems-lab/products-stage/incident-atlas/v3'))
from retrospective import review
event=dict(id='lease',published_at='2026-12-01T00:00:00Z',kind='SYMPTOM',phase='INITIAL',
           signal_group='scheduler',scope='regional',asserted_class=None,summary=sys.argv[1])
result=review(dict(id='local',source_url='fixture',observations=[event]),event['published_at'])
assert result['status']=='REVIEW' and result['attribution'] is None
print(json.dumps(result))
