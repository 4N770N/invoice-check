// The safety gate. Claude Code runs this before every apply_fix call.
// It asks the invoicing system whether a person has approved the fix.
// Anything other than a clear "approved" blocks the call, errors included.
import { api } from '../lib/api.js';
import { readStdin, writeLog } from '../lib/audit.js';

let id = null;
let refusal = null;
try {
  id = (await readStdin()).tool_input?.proposal_id ?? null;
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('proposal_id must be the number of a suggested fix.');
  const { proposal } = await api(`/api/proposals/${id}`);
  if (proposal.status === 'proposed') refusal = `Fix ${id} needs a person's approval first. Ask the user to open ${proposal.approve_url}`;
  else if (proposal.status !== 'approved') refusal = `Fix ${id} can't be applied: it is already ${proposal.status}.`;
} catch (e) {
  refusal = `Blocked, because the approval couldn't be checked: ${e.message}`;
}

writeLog(refusal ? 'blocked' : 'allowed', id, refusal);
if (refusal) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: refusal },
  }));
}
// No output when approved: the hook only ever says no. Claude Code's own
// permission prompts still decide the rest.
