export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: { error?: string; fields?: string[]; code?: string; message?: string; index?: number | null } & Record<string, unknown>,
  ) {
    super(body?.error ?? `HTTP ${status}`);
  }
}

/** True when the request never reached the server (offline, DNS, CORS). */
export const isNetworkError = (e: unknown) => e instanceof TypeError;

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  // Changes always go as JSON: the server refuses anything else (that is part of its CSRF protection).
  const change = method !== 'GET' && method !== 'HEAD';
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: change ? { 'content-type': 'application/json' } : undefined,
    body: change ? JSON.stringify(body ?? {}) : undefined,
  });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: 'bad_response' };
  }
  if (!res.ok) throw new ApiError(res.status, data as ApiError['body']);
  return data as T;
}
