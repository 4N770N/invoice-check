import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findPhp } from '../billing/run-php.js';

// winget installs PHP under the user's own folder, and user names have ä and ö.
test('PHP works from a folder with ä, spaces and symbols in its name', { skip: process.platform !== 'win32' }, t => {
  const from = dirname(findPhp());
  const dir = mkdtempSync(join(tmpdir(), 'invoice-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const home = join(dir, 'Jäntti & Co (test)');
  mkdirSync(join(home, 'ext'), { recursive: true });
  for (const f of ['php.exe', 'php8.dll', 'libsqlite3.dll', 'ext/php_pdo_sqlite.dll']) copyFileSync(join(from, f), join(home, f));
  const script = "import { runPhp } from './billing/run-php.js'; runPhp(['-r', 'new PDO(\"sqlite::memory:\"); echo \"works\";'], { stdio: 'inherit' });";
  for (const env of [{ PHP_BIN: join(home, 'php.exe') }, { PHP_BIN: '', LOCALAPPDATA: '', PATH: home, Path: home }]) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: join(import.meta.dirname, '..'), env: { SystemRoot: process.env.SystemRoot, ...env }, encoding: 'utf8' });
    assert.equal(r.stdout, 'works', r.stderr);
  }
});
