/**
 * INBOX-001 W2 DB INTEGRATION through the real inbox routes, supabase-js,
 * PostgREST and Postgres (migrations 109 + 110) on a LOCAL Supabase, with the
 * WhatsApp provider faked under the real factory (R16):
 *   AC-R1 (SQL scoping, cross-tenant 404 and no write), AC-R10 (no sentinel in
 *   whatsapp_messages, audit or logs), AC-R11 (one audit row), AC-R13 (list p95
 *   ≤300 ms over 1,000 conversations × 20 messages; thread 50 + older pages),
 *   AC-R14 (two concurrent retries → one provider call, real SQL claim).
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/app/api/dashboard/inbox/__tests__/inbox-staff.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Fake data only (+999 phones);
 * cleanup deletes only the restaurants this run created.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')

import { localSupabaseUrl } from '../../../../../../scripts/eats365-crm-setup-guard'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { installFakeWhatsAppProviders, assertFakeProviders, type FakeWhatsApp } from '@/test-utils/fake-whatsapp-provider'
import { _resetProviders } from '@/infrastructure/whatsapp/provider-factory'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import { GET as listRoute } from '../route'
import { GET as unreadRoute } from '../unread/route'
import { GET as threadRoute } from '../[conversationId]/route'
import { POST as sendTextRoute } from '../[conversationId]/messages/route'
import { POST as retryRoute } from '../[conversationId]/messages/[messageId]/retry/route'
import { POST as resolveRoute } from '../[conversationId]/resolve/route'
import { POST as reopenRoute } from '../[conversationId]/reopen/route'
import { POST as readRoute } from '../[conversationId]/read/route'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

const KEY = randomBytes(32)
const keyring = InboxKeyring.fromKeys(KEY)
const SENTINEL = `SENTINEL-${randomUUID()}`
const A = randomUUID()
const B = randomUUID()
const PERF = randomUUID()
const USER_A = randomUUID()
const USER_B = randomUUID()
const pnid = () => `9${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 1e4)}`
// +999 is an unassigned country code: these numbers can never belong to anyone (the repo is public).
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`

function as(restaurantId: string, userId: string) {
  vi.mocked(getTenantContext).mockResolvedValue({ userId, restaurantId, role: 'staff', tenantStatus: 'active' })
}
const url = (path: string) => `http://localhost/api/dashboard/inbox${path}`
const post = (path: string, body: unknown) => new NextRequest(url(path), { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })

/** One conversation with an inbound message (through W1's SQL function) and an open service window. */
function conversationWithInbound(restaurantId: string, text = '我想訂位'): { id: string; phone: string; inboundId: string } {
  const phone = fakePhone()
  const sealed = keyring.seal(text)
  const row = psql(`SELECT conversation_id || '|' || message_id FROM record_inbox_inbound('${restaurantId}', '${phone}', 'Diner', 'wamid.${randomUUID()}', now(), 'text', '${sealed.ciphertext}', '${sealed.keyId}')`)
  const [id, inboundId] = row.split('|')
  psql(`INSERT INTO conversation_windows (restaurant_id, phone_e164) VALUES ('${restaurantId}', '${phone}')`)
  return { id, phone, inboundId }
}

const snapshot = (restaurantId: string) =>
  psql(`SELECT md5(coalesce(string_agg(row_to_json(c)::text, ',' ORDER BY c.id), '')) || md5(coalesce((SELECT string_agg(row_to_json(m)::text, ',' ORDER BY m.id) FROM inbox_messages m WHERE m.restaurant_id = '${restaurantId}'), ''))
        FROM inbox_conversations c WHERE c.restaurant_id = '${restaurantId}'`)

let fake: FakeWhatsApp

d('INBOX-001 W2 staff inbox on a real Supabase', { timeout: 120_000 }, () => {
  beforeAll(() => {
    psql(`NOTIFY pgrst, 'reload schema'`)
    for (const [id, name] of [[A, 'W2 A'], [B, 'W2 B'], [PERF, 'W2 perf']]) {
      psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id) VALUES ('${id}', '${name}', 'inbox001-w2-${id}', '+85230000000', '${pnid()}')`)
      psql(`INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${id}')`) // W2d: inbox switched on (migration 113)
    }
  })

  beforeEach(() => {
    vi.stubEnv('INBOX_ENCRYPTION_KEY', KEY.toString('base64'))
    fake = installFakeWhatsAppProviders()
    assertFakeProviders(fake) // R16: no test below can reach Kapso
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    _resetProviders()
    const ids = `'${A}', '${B}', '${PERF}'`
    psql(`DELETE FROM admin_audit_logs WHERE user_id IN ('${USER_A}', '${USER_B}');
          DELETE FROM conversation_windows WHERE restaurant_id IN (${ids}); DELETE FROM whatsapp_messages WHERE restaurant_id IN (${ids});
          DELETE FROM inbox_conversations WHERE restaurant_id IN (${ids}); DELETE FROM restaurants WHERE id IN (${ids})`)
  })

  it("AC-R1 restaurant B with A's conversation and message ids → 404 on every route, A's rows byte-identical, no send, no audit", async () => {
    const convA = conversationWithInbound(A)
    const failed = psql(`SELECT record_inbox_staff_send('${A}', '${convA.id}', '${USER_A}', now(), NULL, 'text', NULL, NULL, NULL, 'failed', '131000 x')`)
    const before = snapshot(A)
    as(B, USER_B)
    const results = [
      await threadRoute(new NextRequest(url(`/${convA.id}`)), p({ conversationId: convA.id })),
      await sendTextRoute(post(`/${convA.id}/messages`, { text: 'hi' }), p({ conversationId: convA.id })),
      await retryRoute(post(`/${convA.id}/messages/${failed}/retry`, {}), p({ conversationId: convA.id, messageId: failed })),
      await readRoute(post(`/${convA.id}/read`, { upToMessageId: convA.inboundId }), p({ conversationId: convA.id })),
      await resolveRoute(post(`/${convA.id}/resolve`, {}), p({ conversationId: convA.id })),
      await reopenRoute(post(`/${convA.id}/reopen`, {}), p({ conversationId: convA.id })),
    ]
    expect(results.map((r) => r.status)).toEqual([404, 404, 404, 404, 404, 404])
    expect(snapshot(A)).toBe(before)
    expect(fake.sends).toEqual([])
    expect(psql(`SELECT count(*) FROM admin_audit_logs WHERE user_id = '${USER_B}'`)).toBe('0')
    const listB = await (await listRoute(new NextRequest(url('?view=open')))).json()
    expect(listB.conversations.map((c: { id: string }) => c.id)).not.toContain(convA.id)
    const unreadB = await (await unreadRoute()).json()
    expect(unreadB.total).toBe(Number(psql(`SELECT coalesce(sum(unread_count), 0) FROM inbox_conversations WHERE restaurant_id = '${B}'`)))
    as(A, USER_A)
    expect((await (await unreadRoute()).json()).total).toBeGreaterThanOrEqual(1)
  })

  it('AC-R10 after a staff text send the sentinel is absent from whatsapp_messages, inbox rows, audit metadata and logs; AC-R11 one audit row', async () => {
    const conv = conversationWithInbound(A)
    as(A, USER_A)
    const lines: string[] = []
    const spies = (['log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')))
    )
    const res = await sendTextRoute(post(`/${conv.id}/messages`, { text: `${SENTINEL} 今晚 7 點 4 位` }), p({ conversationId: conv.id }))
    spies.forEach((s) => s.mockRestore())
    expect(res.status).toBe(200)
    const { message } = await res.json()
    expect(message).toMatchObject({ author: 'staff', status: 'sent', text: `${SENTINEL} 今晚 7 點 4 位` })
    expect(fake.sends).toEqual([{ method: 'sendText', phoneNumberId: expect.any(String), to: conv.phone }])

    const wa = psql(`SELECT string_agg(row_to_json(w)::text, ',') FROM whatsapp_messages w WHERE restaurant_id = '${A}' AND phone_e164 = '${conv.phone}'`)
    expect(wa).toContain('"content_preview":"[staff message]"')
    expect(wa).not.toContain(SENTINEL)
    expect(psql(`SELECT string_agg(row_to_json(m)::text, ',') FROM inbox_messages m WHERE id = '${message.id}'`)).not.toContain(SENTINEL)
    const auditRows = psql(`SELECT action || '|' || resource_id || '|' || details::text FROM admin_audit_logs WHERE user_id = '${USER_A}' AND resource_id = '${conv.id}'`)
    expect(auditRows.split('\n')).toHaveLength(1)
    expect(auditRows).toContain(`inbox.send_text|${conv.id}|`)
    expect(JSON.parse(auditRows.split('|').slice(2).join('|'))).toEqual({ restaurant_id: A, conversation_id: conv.id, message_id: message.id })
    expect(auditRows).not.toContain(SENTINEL)
    expect(lines.join('\n')).not.toContain(SENTINEL)
    expect(lines.join('\n')).not.toContain(conv.phone.slice(1))
    // F1: a staff reply hands the conversation over.
    expect(psql(`SELECT handoff_reason FROM inbox_conversations WHERE id = '${conv.id}'`)).toBe('staff_reply')
  })

  it('AC-R14 two concurrent retries on the real SQL claim → one provider call; the message ends sent', async () => {
    const conv = conversationWithInbound(A)
    const sealed = keyring.seal('retry me')
    const failed = psql(`SELECT record_inbox_staff_send('${A}', '${conv.id}', '${USER_A}', now(), NULL, 'text', '${sealed.ciphertext}', '${sealed.keyId}', NULL, 'failed', '131000 x')`)
    as(A, USER_A)
    const retry = () => retryRoute(post(`/${conv.id}/messages/${failed}/retry`, {}), p({ conversationId: conv.id, messageId: failed }))
    const statuses = (await Promise.all([retry(), retry(), retry()])).map((r) => r.status).sort()
    expect(statuses).toEqual([200, 409, 409])
    expect(fake.sends.filter((s) => s.to === conv.phone)).toHaveLength(1)
    expect(psql(`SELECT status || '|' || (retry_claimed_at IS NULL) || '|' || (provider_message_id LIKE 'wamid.fake-%') FROM inbox_messages WHERE id = '${failed}'`)).toBe('sent|true|true')
    expect(psql(`SELECT count(*) FROM admin_audit_logs WHERE user_id = '${USER_A}' AND action = 'inbox.retry' AND details->>'message_id' = '${failed}'`)).toBe('1')
  })

  it('AC-R11 resolve and reopen each write one audit row; resolve ends handover', async () => {
    const conv = conversationWithInbound(A)
    psql(`SELECT set_inbox_handover('${A}', '${conv.phone}', 'keyword')`)
    as(A, USER_A)
    expect((await resolveRoute(post(`/${conv.id}/resolve`, {}), p({ conversationId: conv.id }))).status).toBe(200)
    expect(psql(`SELECT (handoff_at IS NULL) || '|' || (resolved_at IS NOT NULL) FROM inbox_conversations WHERE id = '${conv.id}'`)).toBe('true|true')
    expect((await reopenRoute(post(`/${conv.id}/reopen`, {}), p({ conversationId: conv.id }))).status).toBe(200)
    expect(psql(`SELECT string_agg(action, ',' ORDER BY created_at) FROM admin_audit_logs WHERE user_id = '${USER_A}' AND resource_id = '${conv.id}'`)).toBe('inbox.resolve,inbox.reopen')
  })

  // W2e (code review r2 #4, migration 114): the sidebar total counts only conversations that are not resolved.
  it('AC-R2-4 resolving a conversation with 2 unread drops the unread total by 2; reopening brings them back', async () => {
    const conv = conversationWithInbound(A, 'first')
    const sealed = keyring.seal('second')
    psql(`SELECT 1 FROM record_inbox_inbound('${A}', '${conv.phone}', 'Diner', 'wamid.${randomUUID()}', now(), 'text', '${sealed.ciphertext}', '${sealed.keyId}')`)
    expect(psql(`SELECT unread_count FROM inbox_conversations WHERE id = '${conv.id}'`)).toBe('2')
    as(A, USER_A)
    const total = async () => ((await (await unreadRoute()).json()) as { total: number }).total
    const before = await total()
    expect((await resolveRoute(post(`/${conv.id}/resolve`, {}), p({ conversationId: conv.id }))).status).toBe(200)
    expect(await total()).toBe(before - 2)
    expect((await reopenRoute(post(`/${conv.id}/reopen`, {}), p({ conversationId: conv.id }))).status).toBe(200)
    expect(await total()).toBe(before)
  })

  it('AC-R13 list p95 ≤300 ms for 1,000 conversations × 20 messages; thread returns 50 then pages older', async () => {
    const sealed = keyring.seal('哈囉，想問下聽日有冇位？')
    psql(`
      INSERT INTO inbox_conversations (restaurant_id, phone_e164, contact_name, unread_count, last_message_at, last_inbound_at)
      SELECT '${PERF}', '+999' || lpad(g::text, 9, '0'), 'Perf ' || g, g % 3, now() - (g || ' minutes')::interval, now() - (g || ' minutes')::interval
        FROM generate_series(1, 1000) g;
      INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, automated, message_type, body_ciphertext, body_key_id, sent_at, status)
      SELECT c.restaurant_id, c.id, CASE WHEN k % 2 = 0 THEN 'in' ELSE 'out' END, k % 2 = 1, 'text', '${sealed.ciphertext}', '${sealed.keyId}',
             c.last_message_at - (k || ' seconds')::interval, CASE WHEN k % 2 = 1 THEN 'delivered' END
        FROM inbox_conversations c CROSS JOIN generate_series(0, 19) k WHERE c.restaurant_id = '${PERF}';
      UPDATE inbox_conversations c SET last_message_id = (SELECT m.id FROM inbox_messages m WHERE m.conversation_id = c.id ORDER BY m.sent_at DESC LIMIT 1)
       WHERE c.restaurant_id = '${PERF}';
      ANALYZE inbox_conversations; ANALYZE inbox_messages;`)
    expect(psql(`SELECT count(*) FROM inbox_messages WHERE restaurant_id = '${PERF}'`)).toBe('20000')
    as(PERF, USER_A)
    const timings: number[] = []
    let first: { conversations: Array<{ id: string; preview: { text: string } }>; nextCursor: string } | null = null
    for (let i = 0; i < 40; i++) {
      const started = performance.now()
      const res = await listRoute(new NextRequest(url('?view=open')))
      const body = await res.json()
      timings.push(performance.now() - started)
      if (i === 0) first = body
    }
    timings.sort((x, y) => x - y)
    const p95 = timings[Math.ceil(timings.length * 0.95) - 1]
    console.info(JSON.stringify({ event: 'ac-r13.list', samples: timings.length, p50: Math.round(timings[19]), p95: Math.round(p95), max: Math.round(timings[39]) }))
    expect(p95).toBeLessThanOrEqual(300)
    expect(first?.conversations).toHaveLength(50)
    expect(first?.conversations[0].preview.text).toBe('哈囉，想問下聽日有冇位？')
    const page2 = await (await listRoute(new NextRequest(url(`?view=open&before=${encodeURIComponent(first?.nextCursor ?? '')}`)))).json()
    expect(page2.conversations).toHaveLength(50)
    expect(new Set([...(first?.conversations ?? []), ...page2.conversations].map((c: { id: string }) => c.id)).size).toBe(100)

    const big = conversationWithInbound(PERF)
    psql(`INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, message_type, sent_at)
          SELECT '${PERF}', '${big.id}', 'in', 'text', now() - (g || ' seconds')::interval FROM generate_series(1, 119) g`)
    const thread = async (before?: string) =>
      (await (await threadRoute(new NextRequest(url(`/${big.id}${before ? `?before=${encodeURIComponent(before)}` : ''}`)), p({ conversationId: big.id }))).json()) as {
        messages: Array<{ id: string }>
        olderCursor: string | null
      }
    const t1 = await thread()
    const t2 = await thread(t1.olderCursor ?? undefined)
    const t3 = await thread(t2.olderCursor ?? undefined)
    expect([t1.messages.length, t2.messages.length, t3.messages.length]).toEqual([50, 50, 20])
    expect(t3.olderCursor).toBeNull()
    expect(new Set([...t1.messages, ...t2.messages, ...t3.messages].map((m) => m.id)).size).toBe(120)
  })
})
