// Records what happened after an apply_fix call ran.
import { readStdin, writeLog } from '../lib/audit.js';

const input = await readStdin().catch(() => null);
if (input) writeLog('result', input.tool_input?.proposal_id ?? null, input.error ?? input.tool_response ?? null);
