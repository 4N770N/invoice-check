import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setPin, startBilling } from './helper.js';

const PIN = '4821';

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
