import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startBilling } from '../../tests/helper.js';

const PIN = '4821';
const TOOL = 'mcp__plugin_invoice-check_billing__apply_fix';
let billing, dir, approved, waiting;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'invoice-check-'));
  billing = await startBilling({ pin: PIN });
  const propose = async invoice_number => (await billing.post('/api/proposals', { type: 'send_reminder', invoice_number, reason: 'Unpaid' })).body.proposal.id;
  waiting = await propose(1095);
  approved = await propose(1181);
  await billing.decide(approved, PIN);
});
after(async () => { await billing?.stop(); rmSync(dir, { recursive: true, force: true }); });

async function run(script, stdin, env = {}) {
  const child = spawn(process.execPath, [join(import.meta.dirname, '../hooks', script)], {
    env: { ...process.env, INVOICE_CHECK_URL: billing.url, CLAUDE_PLUGIN_DATA: dir, ...env }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stdin.end(typeof stdin === 'string' ? stdin : JSON.stringify(stdin));
  const [code] = await once(child, 'close');
  return { code, out };
}
const ask = (proposal_id, env) => run('approval.js', { hook_event_name: 'PreToolUse', tool_name: TOOL, tool_input: { proposal_id } }, env);
const answer = r => { assert.equal(r.code, 0); return JSON.parse(r.out).hookSpecificOutput; };
const log = () => readFileSync(join(dir, 'audit.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('blocks an unapproved fix and says where to approve it', async () => {
  const a = answer(await ask(waiting));
  assert.equal(a.hookEventName, 'PreToolUse');
  assert.equal(a.permissionDecision, 'deny');
  assert.ok(a.permissionDecisionReason.includes(`${billing.url}/approve/${waiting}`));
  const last = log().at(-1);
  assert.equal(last.event, 'blocked');
  assert.equal(last.proposal_id, waiting);
  assert.ok(Date.parse(last.time));
});

test('gives no opinion on an approved fix, so normal permission prompts still apply', async () => {
  const r = await ask(approved);
  assert.deepEqual(r, { code: 0, out: '' });
  assert.equal(log().at(-1).event, 'allowed');
});

test('blocks when the fix number is missing, odd or unknown', async () => {
  for (const id of [undefined, null, 'abc', '../proposals/1', 1.5, -1, 99999, [approved]]) {
    assert.equal(answer(await ask(id)).permissionDecision, 'deny', String(id));
  }
});

test('blocks when the invoicing system is not running', async () => {
  const a = answer(await ask(approved, { INVOICE_CHECK_URL: 'http://127.0.0.1:9' }));
  assert.equal(a.permissionDecision, 'deny');
  assert.match(a.permissionDecisionReason, /npm run billing/);
});

test('blocks when it cannot read the request', async () => {
  for (const stdin of ['', 'not json', 'null']) assert.equal(answer(await run('approval.js', stdin)).permissionDecision, 'deny');
});

test('still decides when the log cannot be written', async () => {
  const file = join(dir, 'a-file');
  writeFileSync(file, '');
  assert.equal(answer(await ask(waiting, { CLAUDE_PLUGIN_DATA: file })).permissionDecision, 'deny');
  assert.deepEqual(await ask(approved, { CLAUDE_PLUGIN_DATA: file }), { code: 0, out: '' });
});

test('writes the result of every applied or failed fix to the log', async () => {
  await run('log.js', { hook_event_name: 'PostToolUse', tool_input: { proposal_id: 7 }, tool_response: [{ type: 'text', text: 'done' }] });
  assert.deepEqual({ ...log().at(-1), time: 0 }, { time: 0, event: 'result', proposal_id: 7, detail: [{ type: 'text', text: 'done' }] });
  await run('log.js', { hook_event_name: 'PostToolUseFailure', tool_input: { proposal_id: 8 }, error: 'stale' });
  assert.equal(log().at(-1).detail, 'stale');
});

test('hooks.json guards the exact tool name and blocks if the hook itself fails', () => {
  const { hooks } = JSON.parse(readFileSync(join(import.meta.dirname, '../hooks/hooks.json'), 'utf8'));
  for (const event of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure']) assert.equal(hooks[event][0].matcher, TOOL);
  assert.equal(hooks.PreToolUse[0].hooks[0].onFailure, 'block');
  for (const [entry] of Object.values(hooks)) assert.ok(existsSync(entry.hooks[0].args[0].replace('${CLAUDE_PLUGIN_ROOT}', join(import.meta.dirname, '..'))));
});
