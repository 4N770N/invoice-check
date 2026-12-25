import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runPhp } from '../billing/run-php.js';

const root = join(import.meta.dirname, '..');
const key = JSON.parse(readFileSync(join(root, 'billing/answer-key.json'), 'utf8'));

async function php(args, env = {}) {
  const child = runPhp(args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { err += d; });
  const [code] = await once(child, 'close');
  assert.equal(code, 0, err || out);
  return out;
}

function dump(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  const all = Object.fromEntries(['customers', 'invoices', 'payments'].map(t => [t, db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()]));
  db.close();
  return all;
}

test('reference numbers get the Finnish check digit', async () => {
  assert.equal(await php(['-r', "require 'billing/src/db.php'; echo reference_number('123456');"]), '1234561');
});

test('seeding creates the same data every time', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'invoice-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [a, b] = [join(dir, 'a.db'), join(dir, 'b.db')];
  const out = await php(['billing/seed.php'], { BILLING_DB: a });
  await php(['billing/seed.php'], { BILLING_DB: b });
  assert.match(out, /200 invoices, 12 problems/);
  assert.equal(dump(a).invoices.length, 200);
  assert.deepEqual(dump(a), dump(b));
  // Seeding again replaces the data instead of adding to it.
  await php(['billing/seed.php'], { BILLING_DB: a });
  assert.deepEqual(dump(a), dump(b));
});

test('the answer key lists 12 problems and 3 traps', () => {
  assert.equal(key.problems.length, 12);
  assert.equal(key.traps.length, 3);
});

test('nothing in the data happens after the demo day', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'invoice-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await php(['billing/seed.php'], { BILLING_DB: join(dir, 'a.db') });
  const { invoices, payments } = dump(join(dir, 'a.db'));
  assert.deepEqual(invoices.filter(i => i.issued_on > '2026-12-28').map(i => i.number), []);
  assert.deepEqual(payments.filter(p => p.paid_on > '2026-12-28').map(p => p.id), []);
});

test('payments on one invoice are numbered in the order they were paid', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'invoice-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await php(['billing/seed.php'], { BILLING_DB: join(dir, 'a.db') });
  const last = {};
  for (const p of dump(join(dir, 'a.db')).payments) {
    assert.ok(!(p.paid_on <= last[p.reference]), `payment ${p.id}`);
    last[p.reference] = p.paid_on;
  }
});
