// Talks to the invoicing system. Used by the MCP server and the approval hook.
const BASE = (process.env.INVOICE_CHECK_URL || 'http://127.0.0.1:8099').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  let res, data;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    data = await res.json();
  } catch {
    if (res) throw new ApiError('bad_answer', `The invoicing system at ${BASE} gave an answer that isn't JSON.`);
    throw new ApiError('offline', `The invoicing system isn't answering at ${BASE}. Start it with "npm run billing" in the invoice-check folder.`);
  }
  if (!res.ok) throw new ApiError(data?.error?.code ?? 'error', data?.error?.message ?? `The invoicing system answered ${res.status}.`);
  return data;
}
