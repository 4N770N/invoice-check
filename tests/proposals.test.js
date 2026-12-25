import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setPin, startBilling } from './helper.js';

const PIN = '4821';
let billing;
before(async () => { billing = await startBilling({ pin: PIN }); });
after(() => billing?.stop());

const paymentsOf = async number => (await billing.get(`/api/invoices/${number}`)).body.payments;
const propose = body => billing.post('/api/proposals', { reason: 'Test reason', ...body });
const apply = id => billing.post(`/api/proposals/${id}/apply`);
const statusOf = async id => (await billing.get(`/api/proposals/${id}`)).body.proposal.status;
const stillListed = async number => (await billing.get('/api/mismatches')).body.mismatches
  .some(m => m.invoice_number === number || m.candidates.includes(number));

async function proposeRefund(number, amount_cents) {
  const payment = (await paymentsOf(number)).at(-1);
  const r = await propose({ type: 'refund', payment_id: payment.id, amount_cents });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { id: r.body.proposal.id, payment, proposal: r.body.proposal };
}

test('a refund is applied once, and only after a person approves it', async () => {
  const { id, payment, proposal } = await proposeRefund(1057, 12850);
  const refunds = () => billing.sql('SELECT * FROM refunds WHERE payment_id = ?', payment.id).length;
  assert.equal(proposal.status, 'proposed');
  assert.equal(proposal.invoice_number, 1057);
  assert.equal(proposal.approve_url, `${billing.url}/approve/${id}`);

  let r = await apply(id);
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, 'not_approved');
  assert.equal(refunds(), 0);

  assert.equal((await billing.decide(id, '0000')).status, 403);
  assert.equal((await apply(id)).status, 403);

  assert.equal((await billing.decide(id, PIN)).status, 200);
  assert.equal(refunds(), 0); // approving alone moves no money
  assert.equal((await apply(id)).status, 200);
  r = await apply(id);
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'already_applied');
  assert.equal(refunds(), 1);
  assert.equal(await stillListed(1057), false);
});

test('a rejected suggestion can never be applied', async () => {
  const { id } = await proposeRefund(1084, 10000);
  assert.equal((await billing.decide(id, PIN, 'reject')).status, 200);
  assert.equal(await statusOf(id), 'rejected');
  assert.equal((await billing.decide(id, PIN)).status, 409); // decided already
  assert.equal((await apply(id)).status, 403);
});

test('a stray payment can be moved to its invoice', async () => {
  const stray = (await billing.get('/api/mismatches')).body.mismatches.find(m => m.candidates.includes(1063));
  const { body } = await propose({ type: 'match_payment', payment_id: stray.payment_ids[0], invoice_number: 1063 });
  await billing.decide(body.proposal.id, PIN);
  assert.equal((await apply(body.proposal.id)).status, 200);
  assert.equal((await paymentsOf(1063)).length, 1);
  assert.equal(await stillListed(1063), false);
});

test('a reminder is recorded and shown on the mismatch', async () => {
  const { body } = await propose({ type: 'send_reminder', invoice_number: 1095 });
  await billing.decide(body.proposal.id, PIN);
  assert.equal((await apply(body.proposal.id)).status, 200);
  const m = (await billing.get('/api/mismatches')).body.mismatches.find(x => x.invoice_number === 1095);
  assert.equal(m.reminder_sent, true);
});

test('a fix is refused when the payments changed after approval', async () => {
  const { id, payment } = await proposeRefund(1172, 4000);
  await billing.decide(id, PIN);
  billing.sql('UPDATE payments SET amount_cents = 41500 WHERE id = ?', payment.id);
  const r = await apply(id);
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'stale');
  assert.equal(billing.sql('SELECT * FROM refunds WHERE payment_id = ?', payment.id).length, 0);
});

test('suggestions that make no sense are refused', async () => {
  const [normal] = await paymentsOf(1001);
  const extra = (await paymentsOf(1133)).at(-1);
  const bad = [
    { type: 'refund', payment_id: extra.id, amount_cents: 999999 },     // more than was overpaid
    { type: 'refund', payment_id: normal.id, amount_cents: 100 },       // nothing overpaid
    { type: 'refund', payment_id: extra.id, amount_cents: 0 },
    { type: 'refund', payment_id: extra.id, amount_cents: 89.9 },
    { type: 'refund', payment_id: extra.id, amount_cents: 100, invoice_number: 1001 }, // another invoice's payment
    { type: 'match_payment', payment_id: normal.id, invoice_number: 1149 }, // already on an invoice
    { type: 'send_reminder', invoice_number: 1001 },                    // already paid
    { type: 'delete_everything' },
    { type: 'refund', payment_id: extra.id, amount_cents: 100, reason: '  ' },
  ];
  for (const body of bad) assert.equal((await propose(body)).status, 422, JSON.stringify(body));
  assert.equal((await propose({ type: 'refund', payment_id: 999999, amount_cents: 100 })).status, 404);
  assert.equal((await propose({ type: 'send_reminder', invoice_number: 9999 })).status, 404);
  assert.equal((await billing.get('/api/proposals/9999')).status, 404);
  assert.equal((await apply(9999)).status, 404);
});

test('text from a payment or from Claude is shown as plain text on the approval page', async () => {
  const { payment } = await proposeRefund(1133, 8990);
  billing.sql("UPDATE payments SET payer_name = '<script>alert(1)</script>', message = '<img src=x>' WHERE id = ?", payment.id);
  const r = await propose({ type: 'refund', payment_id: payment.id, amount_cents: 8990, reason: '<b>bold</b>' });
  const page = (await billing.get(`/approve/${r.body.proposal.id}`)).body;
  assert.match(page, /&lt;script&gt;alert\(1\)/);
  assert.match(page, /89\.90/);
  assert.doesNotMatch(page, /<script|<img|<b>/);
});

test('five wrong PINs lock approvals for a minute', async t => {
  const other = await startBilling({ pin: PIN });
  t.after(() => other.stop());
  const { body } = await other.post('/api/proposals', { type: 'send_reminder', invoice_number: 1181, reason: 'Unpaid' });
  const { id } = body.proposal;
  for (let i = 0; i < 5; i++) assert.equal((await other.decide(id, '0000')).status, 403);
  assert.equal((await other.decide(id, PIN)).status, 429);
  assert.equal(other.sql('SELECT status FROM proposals WHERE id = ?', id)[0].status, 'proposed');
  other.sql('UPDATE pin_attempts SET locked_until = locked_until - 61');
  assert.equal((await other.decide(id, PIN)).status, 200);
});

test('nothing can be approved before a PIN is set', async t => {
  const other = await startBilling();
  t.after(() => other.stop());
  const { body } = await other.post('/api/proposals', { type: 'send_reminder', invoice_number: 1181, reason: 'Unpaid' });
  const r = await other.decide(body.proposal.id, '');
  assert.equal(r.status, 409);
  assert.match(r.body, /npm run pin/);
});

test('the PIN is stored only as a hash and must have at least 4 digits', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'invoice-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'pin.hash');
  for (const bad of ['123', 'abcd', '']) assert.notEqual(await setPin(bad, file), 0);
  assert.equal(existsSync(file), false);
  assert.equal(await setPin('7391', file), 0);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /7391/);
});
