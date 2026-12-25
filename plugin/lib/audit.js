// The log: one JSON line per event, in the plugin's own data folder.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export async function readStdin() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return JSON.parse(text);
}

export function writeLog(event, proposal_id, detail) {
  const dir = process.env.CLAUDE_PLUGIN_DATA;
  if (!dir) return;
  try {
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, 'audit.jsonl'), JSON.stringify({ time: new Date().toISOString(), event, proposal_id, detail }) + '\n');
  } catch {
    // A full disk or missing folder must never decide whether a fix goes through.
  }
}
