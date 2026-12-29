'use client';
export interface Failed { message: string; code: string; [k: string]: unknown }
export type Answer<T> = { data: T; error?: undefined } | { data?: undefined; error: Failed };

/** Sends one action to the server. Never throws, so the screen always has something to show. */
export async function post<T = Record<string, unknown>>(url: string, body: object | FormData): Promise<Answer<T>> {
  try {
    const form = body instanceof FormData;
    const res = await fetch(url, { method: 'POST', body: form ? body : JSON.stringify(body), headers: form ? undefined : { 'content-type': 'application/json' } });
    const json = await res.json().catch(() => null) as { error?: Failed } | null;
    if (res.ok && json) return { data: json as T };
    return { error: json?.error ?? { message: `The server gave no clear answer (${res.status}).`, code: 'unexpected' } };
  } catch { return { error: { message: 'The app could not be reached. Check your connection.', code: 'offline' } }; }
}
export const canReload = (id: string) => fetch(`/api/proposals/${id}`, { cache: 'no-store' }).then((r) => r.ok, () => false);
export const act = <T,>(id: string, action: string, base: number, body: object = {}) => post<T>(`/api/proposals/${id}/${action}`, { ...body, base });
