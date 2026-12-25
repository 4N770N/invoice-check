// Starts PHP with its SQLite extension on. PHP on Windows ships with the
// extension but leaves it off until a php.ini says otherwise.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

let found;

function findPhp() {
  if (found) return found;
  const tries = [process.env.PHP_BIN, 'php'];
  // A terminal opened before PHP was installed doesn't have it on its PATH yet.
  const packages = join(process.env.LOCALAPPDATA ?? '', 'Microsoft/WinGet/Packages');
  if (process.platform === 'win32' && existsSync(packages)) {
    for (const name of readdirSync(packages)) if (name.startsWith('PHP.PHP.')) tries.push(join(packages, name, 'php.exe'));
  }
  for (const bin of tries.filter(Boolean)) {
    const r = spawnSync(bin, ['-n', '-r', 'echo PHP_BINARY;'], { encoding: 'utf8' });
    if (r.status === 0) return (found = realpathSync(r.stdout.trim()));
  }
  throw new Error('PHP was not found. Install PHP 8.2 or newer, or set PHP_BIN to its full path.');
}

export function phpArgs() {
  if (process.platform !== 'win32') return [];
  return ['-n', '-d', `extension_dir=${join(dirname(findPhp()), 'ext')}`, '-d', 'extension=pdo_sqlite'];
}

export function runPhp(args, options = {}) {
  return spawn(findPhp(), [...phpArgs(), ...args], options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const child = runPhp(process.argv.slice(2), { stdio: 'inherit' });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
