import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startBilling } from '../../tests/helper.js';

const PIN = '4821';
let billing, client;

async function connect(url) {
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(new StdioClientTransport({
    command: process.execPath,
    args: [join(import.meta.dirname, '../server/index.js')],
    env: { ...process.env, INVOICE_CHECK_URL: url },
  }));
  return c;
}

before(async () => {
  billing = await startBilling({ pin: PIN });
  client = await connect(billing.url);
});
after(async () => { await client?.close(); await billing?.stop(); });

const call = (name, args = {}, c = client) => c.callTool({ name, arguments: args });
const textOf = r => r.content[0].text;
const dataOf = r => { assert.ok(!r.isError, textOf(r)); return JSON.parse(textOf(r)); };

test('offers six tools and marks which ones change data', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(),
    ['apply_fix', 'find_mismatches', 'get_invoice', 'list_invoices', 'list_payments', 'propose_fix']);
  const hints = Object.fromEntries(tools.map(t => [t.name, t.annotations]));
  for (const name of ['find_mismatches', 'get_invoice', 'list_invoices', 'list_payments']) assert.equal(hints[name].readOnlyHint, true);
  assert.equal(hints.apply_fix.destructiveHint, true);
});

test('the reading tools return the invoicing data', async () => {
  assert.equal(dataOf(await call('find_mismatches')).mismatches.length, 12);
  const { invoice, payments } = dataOf(await call('get_invoice', { number: 1057 }));
  assert.equal(invoice.amount_cents, 12850);
  assert.equal(payments.length, 2);
  assert.equal(dataOf(await call('list_invoices', { limit: 3 })).invoices.length, 3);
  assert.equal(dataOf(await call('list_payments', { reference: invoice.reference })).payments.length, 2);
});

test('a fix can be suggested, but not applied until a person approves', async () => {
  const { payments } = dataOf(await call('get_invoice', { number: 1057 }));
  const { proposal } = dataOf(await call('propose_fix', { type: 'refund', payment_id: payments[1].id, amount_cents: 12850, reason: 'Paid twice' }));
  const refused = await call('apply_fix', { proposal_id: proposal.id });
  assert.ok(refused.isError);
  assert.match(textOf(refused), /approv/i);
  await billing.decide(proposal.id, PIN);
  assert.equal(dataOf(await call('apply_fix', { proposal_id: proposal.id })).proposal.status, 'applied');
});

test('an unknown invoice is an error Claude can explain', async () => {
  const r = await call('get_invoice', { number: 9999 });
  assert.ok(r.isError);
  assert.match(textOf(r), /no invoice 9999/i);
});

test('says how to start the invoicing system when it is not running', async t => {
  const alone = await connect('http://127.0.0.1:9');
  t.after(() => alone.close());
  const r = await call('find_mismatches', {}, alone);
  assert.ok(r.isError);
  assert.match(textOf(r), /npm run billing/);
});
