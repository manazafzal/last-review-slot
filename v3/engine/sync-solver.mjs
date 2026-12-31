// Engine solver is authoritative; deployment copies are generated verbatim.
import { readFileSync, writeFileSync } from 'node:fs';
const mode = process.argv[2];
if (!['--check','--write'].includes(mode) || process.argv.length!==3) {
  throw Error('Usage: node engine/sync-solver.mjs --check|--write');
}
const source=readFileSync(new URL('./solver.mjs',import.meta.url));
const targets=[
  '../hosted/portfolio-v3/modules/proof/solver.mjs',
  '../supabase/functions/proofweave-v3/solver.mjs',
];
for (const path of targets) {
  const url=new URL(path,import.meta.url);
  if(mode==='--write')writeFileSync(url,source);
  else if(!source.equals(readFileSync(url)))throw Error('Generated solver drift: '+path);
}
console.log(mode==='--write'?'Generated solver copies':'Verified exact solver parity');
