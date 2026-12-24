// HTTP helpers shared by the ops scripts that call the hub API (ops F11). Each script passes its own editor id, so the
// identity recorded on audit rows stays what that script sent before.

export function authHeaders(editorId: string): HeadersInit {
  const password = process.env.ADMIN_PASSWORD;
  return password
    ? {
        authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`,
        'x-editor-id': editorId,
      }
    : { 'x-editor-id': editorId };
}

// Throws on a non-2xx status or a `success: false` envelope; returns the envelope's `data`.
export async function apiPost<T>(baseUrl: string, editorId: string, pathname: string, body: unknown): Promise<T> {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: {
      ...authHeaders(editorId),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? payload?.message ?? `POST ${pathname} failed with ${response.status}`);
  }
  return payload.data as T;
}
