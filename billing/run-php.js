// Starts PHP with its SQLite extension on. PHP on Windows ships with the
// extension but leaves it off until a php.ini says otherwise.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

let found;

export function findPhp() {
  if (found) return found;
  if (process.platform !== 'win32') return (found = process.env.PHP_BIN || 'php');
  // Look for the file ourselves instead of asking PHP where it is: PHP answers
  // in the old Windows alphabet, which breaks folder names with ä or ö.
  const path = Object.entries(process.env).find(([name]) => name.toUpperCase() === 'PATH')?.[1] ?? '';
  const tries = [process.env.PHP_BIN, ...path.split(';').filter(Boolean).map(dir => join(dir, 'php.exe'))];
  // A terminal opened before PHP was installed doesn't have it on its PATH yet.
  const packages = join(process.env.LOCALAPPDATA || 'C:/none', 'Microsoft/WinGet/Packages');
  if (existsSync(packages)) {
    for (const name of readdirSync(packages)) if (name.startsWith('PHP.PHP.')) tries.push(join(packages, name, 'php.exe'));
  }
  const usable = tries.find(file => file && existsSync(file) && existsSync(join(dirname(realpathSync(file)), 'ext/php_pdo_sqlite.dll')));
  if (!usable) throw new Error('PHP was not found. Install PHP 8.2 or newer, or set PHP_BIN to the full path of php.exe.');
  return (found = realpathSync(usable));
}

export function phpArgs() {
  if (process.platform !== 'win32') return [];
  return ['-n', '-d', `extension_dir="${join(dirname(findPhp()), 'ext')}"`, '-d', 'extension=pdo_sqlite'];
}

export function runPhp(args, options = {}) {
  return spawn(findPhp(), [...phpArgs(), ...args], options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const child = runPhp(process.argv.slice(2), { stdio: 'inherit' });
  child.on('error', () => { console.error('PHP was not found. Install PHP 8.2 or newer, or set PHP_BIN to its full path.'); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
