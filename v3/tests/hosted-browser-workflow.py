"""Actual browser and local recorded proof handler, no external network actions."""
import argparse,json,subprocess
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect

a=argparse.ArgumentParser()
a.add_argument('chromium')
a.add_argument('--source',default=str(Path(__file__).resolve().parents[1]))
args=a.parse_args()
root=Path(args.source).resolve()
script="""
import {createHandler} from './hosted/portfolio-v3/modules/proof/handler.mjs';
import {readFileSync} from 'node:fs';
const data=JSON.parse(readFileSync('./evidence/curated-fixtures.json'));
const handle=createHandler({supabaseUrl:'https://fixture.invalid',anonKey:'test-only',
fetcher:async(_,opts)=>new Response(JSON.stringify(data.rows.find(x=>x.fixtureId===JSON.parse(opts.body).p_fixture)))});
const out={};for(const row of data.rows){
 const r=await handle(new Request('https://local.invalid/?fixture='+row.fixtureId));
 if(!r.ok)throw Error('local recorded fixture unavailable: '+row.fixtureId);
 out[row.fixtureId]=await r.json();
}
process.stdout.write(JSON.stringify(out));
"""
fixtures=json.loads(subprocess.check_output(['node','--input-type=module','-e',script],cwd=root,text=True))
origin='http://127.0.0.1:8765'
results=[]
html=(root/'hosted/ui/proof-section.html').read_text()
html='<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>'+html+'</body></html>'
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=args.chromium,args=['--no-sandbox','--disable-dev-shm-usage'])
 for w,h in [(1440,900),(390,844)]:
  page=browser.new_page(viewport={'width':w,'height':h})
  pending=[]
  errors=[]
  page.on('pageerror',lambda error:errors.append(str(error)))
  def router(route):
   u=urlsplit(route.request.url)
   if u.netloc=='127.0.0.1:8765':
    if u.path=='/':route.fulfill(content_type='text/html',body=html)
    elif u.path=='/folio/proof-v3-workbench.mjs':route.fulfill(content_type='text/javascript',body=(root/'hosted/ui/proof.mjs').read_text())
    elif u.path=='/folio/proof-key.mjs':route.fulfill(content_type='text/javascript',body=(root/'hosted/ui/proof-key.mjs').read_text())
    else:route.abort()
   elif u.path=='/functions/v1/portfolio-v3/proof':
    if route.request.method=='OPTIONS':
     route.fulfill(status=204,headers={'access-control-allow-origin':'*','access-control-allow-methods':'GET',
      'access-control-allow-headers':'apikey,authorization,accept'})
    else:pending.append((parse_qs(u.query)['fixture'][0],route))
   else:route.abort()
  def wait_for_request(n):
   for _ in range(100):
    if len(pending)>=n:return
    page.wait_for_timeout(10)
   raise AssertionError('fixture request did not start')
  def answer(i,fixture=None,unavailable=False):
   name,route=pending[i]
   route.fulfill(status=503 if unavailable else 200,headers={'access-control-allow-origin':'*'},
    json={} if unavailable else fixtures[fixture or name])
  page.route('**/*',router)
  page.goto(origin,wait_until='domcontentloaded')
  page.locator('#server-run').click();wait_for_request(1)
  page.select_option('#server-fixture','reviewer-absent')
  answer(0)
  page.wait_for_timeout(120)
  assert 'VERIFIED LIVE SERVER COMPUTE' not in page.locator('#server-result').inner_text(),'old case shown under new selection'
  expect(page.locator('#server-run')).to_be_enabled()
  page.locator('#server-run').click();wait_for_request(2);answer(1)
  expect(page.locator('#server-result')).to_contain_text('VERIFIED LIVE SERVER COMPUTE')
  page.locator('summary').click()
  assert json.loads(page.locator('#server-detail').inner_text())['fixture']=='reviewer-absent'
  page.locator('#server-run').click();wait_for_request(3);answer(2,fixture='multi-review')
  expect(page.locator('#server-result')).to_contain_text('WITHHELD')
  page.locator('#server-run').click();wait_for_request(4);answer(3,unavailable=True)
  expect(page.locator('#server-result')).to_contain_text('WITHHELD')
  assert not errors,errors
  results.append({'width':w,'height':h,'staleResponseWithheld':True,'selectedCaseVerified':True,
   'differentFixtureWithheld':True,'outageWithheld':True,'pageErrors':errors})
  page.close()
 browser.close()
print(json.dumps(results,indent=2))
