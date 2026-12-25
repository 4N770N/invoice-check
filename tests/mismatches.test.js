import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { answerKey, startBilling } from './helper.js';

let billing;
before(async () => { billing = await startBilling(); });
after(() => billing?.stop());

const invoiceOf = m => m.invoice_number ?? m.candidates[0];

test('finds exactly the problems in the answer key', async () => {
  const { status, body } = await billing.get('/api/mismatches');
  assert.equal(status, 200);
  const found = body.mismatches.map(m => [invoiceOf(m), m.kind]).sort();
  assert.deepEqual(found, answerKey.problems.map(p => [p.invoice, p.kind]).sort());
});

test('a mismatch carries the amounts and payments behind it', async () => {
  const { body } = await billing.get('/api/mismatches');
  const twice = body.mismatches.find(m => m.invoice_number === 1057);
  assert.equal(twice.invoiced_cents, 12850);
  assert.equal(twice.paid_cents, 25700);
  assert.equal(twice.difference_cents, 12850);
  assert.equal(twice.payment_ids.length, 2);
  assert.equal(twice.reminder_sent, false);
  assert.ok(twice.customer);
  const stray = body.mismatches.find(m => m.candidates.includes(1063));
  assert.equal(stray.invoice_number, null);
  assert.deepEqual(stray.candidates, [1063]);
});

test('an invoice comes with its payments', async () => {
  const { status, body } = await billing.get('/api/invoices/1140');
  assert.equal(status, 200);
  assert.equal(body.invoice.amount_cents, 18000);
  assert.deepEqual(body.payments.map(p => p.amount_cents), [9000, 9000]);
});

test('invoices and payments can be listed', async () => {
  assert.equal((await billing.get('/api/invoices')).body.invoices.length, 20);
  assert.equal((await billing.get('/api/invoices?limit=5')).body.invoices.length, 5);
  assert.equal((await billing.get('/api/invoices?limit=abc')).status, 422);
  const { reference } = (await billing.get('/api/invoices/1057')).body.invoice;
  assert.equal((await billing.get(`/api/payments?reference=${reference}`)).body.payments.length, 2);
});

test('an unknown invoice or address is a clear 404', async () => {
  const r = await billing.get('/api/invoices/9999');
  assert.equal(r.status, 404);
  assert.equal(r.body.error.code, 'not_found');
  assert.match(r.body.error.message, /9999/);
  assert.equal((await billing.get('/api/nothing')).status, 404);
});
