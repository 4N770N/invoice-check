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

// A real invoicing system on its own port, with its own fresh data.
export async function startBilling() {
  const dir = mkdtempSync(join(tmpdir(), 'invoice-check-'));
  const dbPath = join(dir, 'billing.db');
  const env = { ...process.env, BILLING_DB: dbPath };
  const seeded = runPhp(['billing/seed.php'], { cwd: root, env, stdio: 'ignore' });
  const [code] = await once(seeded, 'close');
  if (code !== 0) throw new Error('seeding failed');

  const port = await freePort();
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
    async stop() {
      if (server.exitCode === null && server.signalCode === null) { server.kill(); await once(server, 'exit'); }
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
