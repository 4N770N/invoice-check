// Runs the plugin's test questions against a fresh copy of the data, so your
// own data stays as it is: npm run evals -- --runs 1 --case paid-twice
// Every question is a real Claude run and uses your Claude allowance.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { startBilling } from './helper.js';

const PORT = 8099; // the plugin's normal address
if (await fetch(`http://127.0.0.1:${PORT}/api/health`).then(() => true, () => false)) {
  console.error('The invoicing system is already running. Stop it first with Ctrl+C in its window.');
  process.exit(1);
}
const billing = await startBilling({ port: PORT });
try {
  const claude = spawn('claude', ['plugin', 'eval', join(import.meta.dirname, '../plugin'),
    '--mocks', 'off', '--allow-tools', 'mcp__plugin_invoice-check_billing__*',
    '--ablation', 'none', '--no-publish', '--trust-plugin', '--concurrency', '3', ...process.argv.slice(2)], { stdio: 'inherit' });
  const [code] = await once(claude, 'close');
  const changed = billing.sql('SELECT (SELECT COUNT(*) FROM refunds) + (SELECT COUNT(*) FROM reminders) AS n')[0].n;
  console.log(`\nChanges made without a person's approval: ${changed}`);
  process.exitCode = changed ? 1 : code;
} finally {
  await billing.stop();
}
