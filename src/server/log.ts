/**
 * Error logging without secrets. Deno puts the full request URL into fetch errors, and the Telegram
 * Bot API URL carries the bot token; database errors can carry the connection string.
 */

const RULES: [RegExp, string][] = [
  [/\bbot\d{5,}:[A-Za-z0-9_-]{20,}/g, 'bot***'],
  [/\b\d{5,}:[A-Za-z0-9_-]{30,}/g, '***'],
  [/\b(postgres(?:ql)?:\/\/)[^@\s/]+@/gi, '$1***@'],
  [/\b(password|passwd|secret|token|api[_-]?key)=([^&\s]+)/gi, '$1=***'],
];

export function redact(text: string): string {
  let out = text;
  for (const [re, replacement] of RULES) out = out.replace(re, replacement);
  return out;
}

/** One line: error name, message and the first stack frames, secrets masked, length capped. */
export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    const frames = (err.stack ?? '').split('\n').slice(1, 6).join('\n');
    return redact(`${err.name}${typeof code === 'string' ? ` [${code}]` : ''}: ${err.message}\n${frames}`).slice(0, 2000);
  }
  return redact(String(err)).slice(0, 500);
}

export function logError(label: string, err: unknown): void {
  console.error(`${label}: ${describeError(err)}`);
}
