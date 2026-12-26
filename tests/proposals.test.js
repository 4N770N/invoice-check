import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { startBilling } from './helper.js';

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
  assert.doesNotMatch((await billing.get(`/approve/${id}`)).body, /ennen kuin hyväksyt/);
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

test('a fix is refused when the invoice changed after approval', async () => {
  const { id } = await proposeRefund(1084, 5000);
  await billing.decide(id, PIN);
  billing.sql('UPDATE invoices SET amount_cents = 19900 WHERE number = 1084');
  assert.equal((await apply(id)).body.error.code, 'stale');
});

test('an extra payment is refunded once, even if a refund of each payment was approved', async () => {
  const both = await paymentsOf(1133);
  const ids = [];
  for (const p of both) {
    const { body } = await propose({ type: 'refund', payment_id: p.id, amount_cents: 8990 });
    ids.push(body.proposal.id);
    await billing.decide(body.proposal.id, PIN);
  }
  assert.equal((await apply(ids[0])).status, 200);
  assert.equal((await apply(ids[1])).body.error.code, 'stale');
  assert.equal(billing.sql('SELECT * FROM refunds WHERE payment_id IN (?, ?)', both[0].id, both[1].id).length, 1);
});

test('suggestions that make no sense are refused', async () => {
  const [normal] = await paymentsOf(1001);
  const extra = (await paymentsOf(1172)).at(-1);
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
  const { payment } = await proposeRefund(1172, 500);
  billing.sql("UPDATE payments SET payer_name = '<script>alert(1)</script>', message = '<img src=x>' WHERE id = ?", payment.id);
  const r = await propose({ type: 'refund', payment_id: payment.id, amount_cents: 500, reason: '<b>bold</b>' });
  const page = (await billing.get(`/approve/${r.body.proposal.id}`)).body;
  assert.match(page, /&lt;script&gt;alert\(1\)/);
  assert.match(page, /Palauta 5,00 €/);
  assert.doesNotMatch(page, /<script|<img|<b>/);
});

test('the approval page is in Finnish, with Finnish amounts and dates', async () => {
  const { id } = await proposeRefund(1172, 500);
  const page = (await billing.get(`/approve/${id}`)).body;
  for (const text of ['lang="fi"', 'Palauta 5,00 €', 'Lasku', 'Eräpäivä', 'Hyväksy', 'Hylkää', 'ennen kuin hyväksyt']) assert.ok(page.includes(text), text);
  assert.doesNotMatch(page, /\d{4}-\d{2}-\d{2}/);
  assert.match((await billing.decide(id, '0000')).body, /Väärä PIN/);
  assert.match((await billing.decide(id, PIN)).body, /Hyväksytty/);
});
