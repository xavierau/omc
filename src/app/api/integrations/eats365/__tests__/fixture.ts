// EATS-001 test fixture: the seven routes run unmocked down to the Supabase
// client, which is the repo's recording fake (src/test-utils/recording-supabase).
// Tests script what each table / RPC returns and assert the recorded queries.
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { recordingSupabase, type RecordedQuery } from '@/test-utils/recording-supabase'
import { hashEats365Key } from '@/application/eats365-crm/key'

export const TEST_KEY = 'f00d'.repeat(16)
export const REST_A = '0a000000-0000-4000-8000-00000000000a'
export const REST_B = '0b000000-0000-4000-8000-00000000000b'
export const MEMBER_ID = '1a000000-0000-4000-8000-000000000001'
export const COUPON_ID = '2a000000-0000-4000-8000-000000000001'
export const PHONE = '+85261234567'

type Result = { data?: unknown; error?: { message: string } | null }
type Script = (query: RecordedQuery) => Result | undefined

export const db: { current: ReturnType<typeof recordingSupabase> } = {
  current: recordingSupabase(() => ({ data: null })),
}

export function integrationRow(id: string, over: Record<string, unknown> = {}) {
  return {
    id, restaurant_id: REST_A, provider: 'eats365', name: 'Eats365', status: 'active',
    webhook_secret: 'unused', field_mapping: null, credentials: { key_sha256: hashEats365Key(TEST_KEY) },
    created_at: '2026-12-03T00:00:00Z', updated_at: '2026-12-03T00:00:00Z', ...over,
  }
}

export function memberRow(over: Record<string, unknown> = {}) {
  return { id: MEMBER_ID, phone: PHONE, name: 'Test Diner', points_balance: 120, ...over }
}

export function couponRow(over: Record<string, unknown> = {}) {
  return {
    id: COUPON_ID, restaurant_id: REST_A, type: 'promo', code: 'E365AA', status: 'active', member_id: MEMBER_ID,
    expires_at: null, redeemed_at: null, discount_type: 'percentage', discount_value: 10, max_uses: null,
    current_uses: 0, is_active: true, is_chargeable: true, title: null, description: null, campaign_id: null,
    created_at: '2026-12-01T00:00:00Z', pos_discount_code: null, ...over,
  }
}

/** A fresh integration id + scripted DB per test (the in-memory rate limiter is keyed by Sid and IP). */
export function setup(script: Script = () => undefined, integration: Record<string, unknown> = {}) {
  const sid = randomUUID()
  db.current = recordingSupabase((q) => {
    const scripted = script(q)
    if (scripted) return scripted
    if (q.table === 'pos_integrations') return { data: integrationRow(sid, integration) }
    return { data: null }
  })
  return { sid, ip: `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }
}

export function post(body: unknown, headers: Record<string, string | undefined>): NextRequest {
  const clean = Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined)) as Record<string, string>
  return new NextRequest('http://localhost/api/integrations/eats365/x', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...clean },
  })
}

export function authed(ctx: { sid: string; ip: string }, extra: Record<string, string> = {}) {
  return { sid: ctx.sid, authorization: TEST_KEY, 'x-real-ip': ctx.ip, ...extra }
}

/** Every recorded write: inserts, updates, deletes and RPC calls. */
export function writes(): RecordedQuery[] {
  return db.current.queries.filter(
    (q) => q.table.startsWith('rpc:') || q.calls.some(([m]) => m === 'insert' || m === 'update' || m === 'delete')
  )
}

export function rpcArgs(name: string): Record<string, unknown> | undefined {
  const q = db.current.queries.find((x) => x.table === `rpc:${name}`)
  return q?.calls.find(([m]) => m === 'rpc')?.[1] as Record<string, unknown> | undefined
}
