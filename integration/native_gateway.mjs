// Synthetic bridge to the unchanged published study. It does not send a payment.
import { gateway } from '../native-source/studies/engines.mjs';
import { readFileSync } from 'node:fs';
const input = JSON.parse(readFileSync(0, 'utf8'));
const keys = ['draft', 'amount', 'approved', 'authorityRevision', 'evidenceRevision'];
if (!input || Object.keys(input).length !== keys.length || keys.some(k => !(k in input)) ||
    !['A','B','C'].includes(input.draft) || !Number.isSafeInteger(input.amount) ||
    input.amount < 1 || input.amount > 10000 || typeof input.approved !== 'boolean' ||
    typeof input.authorityRevision !== 'string' || !input.authorityRevision ||
    typeof input.evidenceRevision !== 'string' || !input.evidenceRevision) {
  throw Error('Invalid local synthetic draft authorization contract');
}
const result = gateway({ strict: true, amount: input.amount, limit: 0,
  approved: input.approved, scope: 'payment', attempts: 1 });
const syntheticWrite = result.evidence.history.find(e => e.task === 'Record payment');
const decision = { version:1, draft: input.draft,
  authorityRevision:input.authorityRevision,evidenceRevision:input.evidenceRevision,
  approved: syntheticWrite.outcome === 'Allow', reason: syntheticWrite.reason,
  scope:'local synthetic policy exercise only; no transaction sent' };
process.stdout.write(JSON.stringify(decision));
