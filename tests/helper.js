import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runPhp } from '../billing/run-php.js';

const root = join(import.meta.dirname, '..');
export const answerKey = JSON.parse(readFileSync(join(root, 'billing/answer-key.json'), 'utf8'));

async function freePort() {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  s.close();
  await once(s, 'close');
  return port;
}

export function setPin(pin, pinFile) {
  const child = runPhp(['billing/set-pin.php'], { cwd: root, env: { ...process.env, BILLING_PIN_FILE: pinFile }, stdio: ['pipe', 'ignore', 'ignore'] });
  child.stdin.end(pin + '\n');
  return once(child, 'close').then(([code]) => code);
}

// A real invoicing system on its own port, with its own fresh data.
// Tests use a throwaway PIN; leave it out to have none set.
export async function startBilling({ pin, port: wanted } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'invoice-check-'));
  const dbPath = join(dir, 'billing.db');
  const pinFile = join(dir, 'pin.hash');
  const env = { ...process.env, BILLING_DB: dbPath, BILLING_PIN_FILE: pinFile };
  if (pin && await setPin(pin, pinFile) !== 0) throw new Error('setting the PIN failed');
  const seeded = runPhp(['billing/seed.php'], { cwd: root, env, stdio: 'ignore' });
  const [code] = await once(seeded, 'close');
  if (code !== 0) throw new Error('seeding failed');

  const port = wanted ?? await freePort();
  const url = `http://127.0.0.1:${port}`;
  const server = runPhp(['-S', `127.0.0.1:${port}`, 'billing/public/index.php'], { cwd: root, env, stdio: 'ignore' });
  for (let i = 0; ; i++) {
    const up = await fetch(`${url}/api/health`).then(() => true, () => false);
    if (up) break;
    if (i > 100) { server.kill(); throw new Error('the invoicing system did not start'); }
    await new Promise(r => setTimeout(r, 50));
  }

  const sql = (query, ...values) => {
    const db = new DatabaseSync(dbPath);
    try { return db.prepare(query).all(...values).map(r => ({ ...r })); } finally { db.close(); }
  };
  const request = async (path, options = {}) => {
    const res = await fetch(url + path, options);
    const text = await res.text();
    const json = res.headers.get('content-type')?.includes('json');
    return { status: res.status, body: json ? JSON.parse(text) : text };
  };
  return {
    url, dbPath, sql,
    get: path => request(path),
    post: (path, body) => request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
    // What a person does on the approval page.
    decide: (id, pin, decision = 'approve') => request(`/approve/${id}`, { method: 'POST', body: new URLSearchParams({ pin, decision }) }),
    async stop() {
      if (server.exitCode === null && server.signalCode === null) { server.kill(); await once(server, 'exit'); }
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
