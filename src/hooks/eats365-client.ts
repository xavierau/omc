'use client'

// EATS-002 — network helpers for the dashboard's Eats365 connection. Envelopes
// copied from the routes under src/app/api/dashboard/pos-integrations/**/eats365:
// every success is `{ data }`; errors are `{ error }`. The key exists only in
// the connect and rotate results and is never cached or stored by this module.

export interface Eats365Reveal {
  sid: string
  key: string
  hostUrl: string
}

export type Eats365Status = 'active' | 'inactive'

export type ConnectEats365Result = { ok: true; reveal: Eats365Reveal } | { ok: false; error: string }
export type RotateEats365KeyResult = { ok: true; sid: string; key: string } | { ok: false; error: string }
export type SetEats365StatusResult = { ok: true; status: Eats365Status } | { ok: false; error: string }

export async function connectEats365Request(name: string): Promise<ConnectEats365Result> {
  const result = await post('/api/dashboard/pos-integrations/eats365', { name })
  return result.ok ? { ok: true, reveal: result.data as Eats365Reveal } : result
}

export async function rotateEats365KeyRequest(id: string): Promise<RotateEats365KeyResult> {
  const result = await post(`/api/dashboard/pos-integrations/${id}/eats365/rotate-key`)
  if (!result.ok) return result
  const data = result.data as { sid: string; key: string }
  return { ok: true, sid: data.sid, key: data.key }
}

export async function setEats365StatusRequest(id: string, status: Eats365Status): Promise<SetEats365StatusResult> {
  const result = await post(`/api/dashboard/pos-integrations/${id}/eats365/status`, { status })
  return result.ok ? { ok: true, status: (result.data as { status: Eats365Status }).status } : result
}

async function post(url: string, body?: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, error: typeof json?.error === 'string' ? json.error : 'network_error' }
    return { ok: true, data: json?.data }
  } catch {
    return { ok: false, error: 'network_error' }
  }
}
