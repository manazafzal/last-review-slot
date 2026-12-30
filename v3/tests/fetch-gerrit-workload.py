"""Read public Gerrit change metadata; retain numeric/timestamp facts only.
No review text, names, source code, credentials, or addresses are saved."""
import datetime as dt
import hashlib
import json
from pathlib import Path
import time
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parent.parent / 'evidence/scenario-campaign'
ROOT.mkdir(parents=True, exist_ok=True)
records, queries = [], []
seen = set()
for year in [2023, 2024]:
    for status in ['merged', 'abandoned']:
        for offset in [0, 100]:
            params = {'q': f'project:mediawiki/core status:{status} after:{year}-01-01 before:{year}-12-31',
                      'n': 100, 'S': offset, 'o': 'ALL_REVISIONS'}
            url = 'https://gerrit.wikimedia.org/r/changes/?' + urllib.parse.urlencode(params)
            req = urllib.request.Request(url, headers={'User-Agent': 'ProofWeave bounded public review workload benchmark/1.0'})
            with urllib.request.urlopen(req, timeout=25) as response:
                raw = response.read()
                assert response.status == 200
            fetched = json.loads(raw.split(b'\n', 1)[1])
            queries.append({'url': url, 'count': len(fetched), 'response_sha256': hashlib.sha256(raw).hexdigest()})
            for item in fetched:
                key = item['_number']
                if key in seen:
                    continue
                seen.add(key)
                revisions = sorted({(r['_number'], r['created']) for r in item['revisions'].values()})
                records.append({'change': key, 'project': item['project'], 'status': item['status'],
                                'created': item['created'], 'updated': item['updated'],
                                'submitted': item.get('submitted'),
                                'patchsets': item['current_revision_number'],
                                'revisions': [{'number': number, 'created': created} for number, created in revisions],
                                'insertions': item.get('insertions', 0), 'deletions': item.get('deletions', 0),
                                'comments': item.get('total_comment_count', 0),
                                'had_review_started': item.get('has_review_started', False),
                                'source_query_index': len(queries)-1})
            time.sleep(.2)
records.sort(key=lambda x: (x['created'], x['change']))
out = ROOT / 'gerrit-review-workload.json'
out.write_text(json.dumps(records, indent=2) + '\n')
manifest = {'source': 'Wikimedia Gerrit public MediaWiki core change metadata',
            'documentation': ['https://www.mediawiki.org/wiki/Gerrit',
                              'https://gerrit-review.googlesource.com/Documentation/rest-api-changes.html'],
            'retrieved_utc': dt.datetime.now(dt.timezone.utc).isoformat(),
            'queries': queries, 'rows': len(records), 'snapshot_sha256': hashlib.sha256(out.read_bytes()).hexdigest(),
            'privacy': 'Public change IDs, status, dates, change volume and patchset timestamps only. No author/reviewer identities, comments, subject lines or file contents retained.'}
(ROOT / 'gerrit-review-workload.manifest.json').write_text(json.dumps(manifest, indent=2)+'\n')
print('unique rows:', len(records), 'query rows', sum(q['count'] for q in queries), 'snapshot', manifest['snapshot_sha256'])
