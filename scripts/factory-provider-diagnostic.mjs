const categories = [
  [/workspace trust required|workspace is not trusted/i, 'WORKSPACE_TRUST'],
  [/unknown option|unrecognized (?:option|argument)|invalid (?:option|argument)/i, 'CLI_ARGUMENTS'],
  [/not logged in|authentication (?:failed|required)|invalid api key|unauthorized|please (?:log|sign) in|\b401\b/i, 'AUTH'],
  [/insufficient (?:credits|quota)|credit balance|billing|payment required/i, 'BILLING'],
  [/context[_ -]?(?:length[_ -]?exceeded|window|limit)|maximum context length|prompt (?:is )?too long|too many input tokens/i, 'CONTEXT_LIMIT'],
  [/rate.limit|usage limit|hit your limit|\b429\b/i, 'RATE_LIMIT'],
  [/model (?:not found|is not available)|access to (?:this|the) model/i, 'MODEL_ACCESS'],
  [/forbidden|permission denied|access denied|\b403\b/i, 'ACCESS_DENIED'],
  [/connection (?:error|failed|refused)|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|certificate|timed? ?out/i, 'NETWORK'],
];

// Provider output can include prompts, credentials and paths. Only return
// fixed categories and the OS exit status, never a matched substring.
export function failureDiagnostic(child, events = []) {
  const exitCode = child?.status ?? null;
  const code = child?.error?.code;
  if (['ENOENT', 'EACCES', 'ETIMEDOUT', 'ENOBUFS'].includes(code)) return { reason: code, exitCode };
  if (child?.signal) return { reason: 'SIGNAL', exitCode };
  let reply;
  try { reply = JSON.parse(child?.stdout); } catch { /* CLI may only emit stderr */ }
  if (exitCode === 0 && reply?.is_error === false && typeof reply.result === 'string'
      && !reply.permission_denials?.length && /^[^{]+\{\s*"summary"\s*:/.test(reply.result.trimStart())) {
    return { reason: 'TEXT_BEFORE_JSON', exitCode };
  }
  const failed = reply?.is_error === true || exitCode !== 0;
  const messages = [child?.stderr, ...events, failed && reply?.result, reply?.error?.message, reply?.error,
    ...(Array.isArray(reply?.errors) ? reply.errors.slice(0, 4) : [])];
  const text = messages.filter(value => typeof value === 'string').map(value => value.slice(0, 4096)).join('\n');
  const match = categories.find(([pattern]) => pattern.test(text));
  const reason = reply?.permission_denials?.length ? 'PERMISSION_DENIED'
    : match?.[1] ?? (reply?.is_error === true ? 'PROVIDER_ERROR' : exitCode === 0 ? 'INVALID_RESPONSE' : 'PROCESS_FAILED');
  // Tool names come from a fixed vocabulary; paths and inputs can be private and are never kept.
  const deniedTools = [...new Set((Array.isArray(reply?.permission_denials) ? reply.permission_denials : [])
    .map(denial => denial?.tool_name).filter(name => typeof name === 'string' && /^[A-Za-z_]{1,32}$/.test(name)))].slice(0, 6);
  return { reason, exitCode, ...(reason === 'PERMISSION_DENIED' && deniedTools.length && { deniedTools }) };
}

// Only inspect error events, never tool output or the model's answer.
export function codexFailure(child) {
  const messages = [];
  for (const line of (child.stdout ?? '').trim().split(/\r?\n/).slice(-32)) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type === 'error' || event?.type === 'turn.failed') {
      messages.push(event.message, event.error?.message, event.error?.code, event.error);
    }
  }
  if (!child.error && child.status === 0 && !messages.length) return null;
  return failureDiagnostic(child, messages);
}

// The built-in adapter has a private error channel. Reject unexpected data
// even if the subprocess emitted a JSON object that looks like a diagnostic.
const reasons = new Set([...categories.map(([, reason]) => reason),
  'ENOENT', 'EACCES', 'ENOBUFS', 'SIGNAL', 'PROCESS_FAILED', 'INVALID_RESPONSE', 'PROVIDER_ERROR']);

export function readAdapterDiagnostic(stdout) {
  try {
    const { reason, exitCode } = JSON.parse(stdout);
    if (reasons.has(reason) && (exitCode === null || Number.isSafeInteger(exitCode))) return { reason, exitCode };
  } catch { /* no diagnostic */ }
}
