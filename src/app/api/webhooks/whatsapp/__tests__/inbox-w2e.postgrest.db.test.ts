/**
 * INBOX-001 W2e DB INTEGRATION (code review r2 #2 and the main ruling on it) through the real webhook
 * POST handler, repositories, supabase-js, PostgREST and Postgres on a LOCAL Supabase. The WhatsApp
 * provider is faked under the real port decorators (R16); FlowForge and the email queue are faked at
 * their module boundary (no network, no Redis).
 *
 * Ruling: during handover a receipt image is NOT processed (no receipt row, it stays an inbound inbox
 * message); the Flow submission and the booking confirm code keep changing state with 0 sends; a YES/NO
 * to an outstanding opt-in prompt is recorded with 0 sends; JOIN, CLAIM and receipt confirmations stay
 * blocked (a YES while a receipt waits for confirmation is the receipt's, so it changes nothing).
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/app/api/webhooks/whatsapp/__tests__/inbox-w2e.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Phones are +999 (unassigned); cleanup deletes only
 * the restaurant this run created and its rows.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const logged: Array<{ level: string; event: string; data: unknown }> = []
vi.mock('@/infrastructure/logging/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/logging/logger')>()),
  createWebhookLogger: () => (level: string, event: string, data: unknown) => logged.push({ level, event, data }),
}))
const emailJobs: Array<{ restaurantId: string; submission: unknown }> = []
vi.mock('@/infrastructure/queue/email-queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/queue/email-queue')>()),
  addEmailJob: async (job: { restaurantId: string; submission: unknown }) => {
    emailJobs.push(job)
  },
}))
const extractions: string[] = []
vi.mock('@/infrastructure/flowforge/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/flowforge/client')>()),
  submitReceiptExtraction: async () => (extractions.push('called'), 'ff-job-w2e'),
}))

import { localSupabaseUrl } from '../../../../../../scripts/eats365-crm-setup-guard'
import { installFakeWhatsAppProviders, type FakeWhatsApp } from '@/test-utils/fake-whatsapp-provider'
import { flushInboxMirror } from '@/infrastructure/whatsapp/inbox-mirror'
import { _resetProviders } from '@/infrastructure/whatsapp/provider-factory'
import { _clearRestaurantLookupCache, setInboxHandover } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import { POST } from '../route'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

const PNID = `7${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 1e4)}`
const RID = randomUUID()
// +999 is an unassigned country code: these numbers can never belong to anyone (the repo is public).
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const nowSeconds = () => String(Math.floor(Date.now() / 1000))

function v2(phone: string, message: Record<string, unknown>) {
  return {
    message: { id: `wamid.${randomUUID()}`, from: phone.slice(1), timestamp: nowSeconds(), kapso: { direction: 'inbound' }, ...message },
    conversation: { contact_name: 'Diner Test', phone_number_id: PNID },
    phone_number_id: PNID,
  }
}
const text = (phone: string, body: string) => v2(phone, { type: 'text', text: { body } })
const image = (phone: string) => v2(phone, { type: 'image', image: { id: `media-${randomUUID()}`, mime_type: 'image/jpeg' } })
const flowSubmission = (phone: string) =>
  v2(phone, {
    type: 'interactive',
    interactive: {
      type: 'nfm_reply',
      nfm_reply: {
        name: 'flow',
        body: 'Sent',
        response_json: JSON.stringify({ flow_token: `cf.v1.${RID}.w2e`, clientName: 'Diner Test', clientWhatsapp: phone, topic: 'Private dining' }),
      },
    },
  })

async function post(payload: unknown) {
  const res = await POST(new NextRequest('http://localhost/api/webhooks/whatsapp', { method: 'POST', body: JSON.stringify(payload), headers: { 'content-type': 'application/json' } }))
  await flushInboxMirror()
  return res
}

let fake: FakeWhatsApp
const sendsTo = (phone: string) => fake.sends.filter((s) => s.to.replace(/\D/g, '') === phone.slice(1))
const handover = (phone: string) => psql(`SELECT coalesce(handoff_reason, 'none') FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'`)
const insertMember = (phone: string) => psql(`INSERT INTO members (restaurant_id, phone, name, status) VALUES ('${RID}', '${phone}', 'Diner', 'active') RETURNING id`)
const receiptRows = (memberId: string) => psql(`SELECT coalesce(string_agg(status, ',' ORDER BY created_at), 'none') FROM receipts WHERE restaurant_id = '${RID}' AND member_id = '${memberId}'`)
const inboundRows = (phone: string) =>
  psql(`SELECT coalesce(string_agg(m.message_type, ',' ORDER BY m.created_at), 'none') FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id
         WHERE c.restaurant_id = '${RID}' AND c.phone_e164 = '${phone}' AND m.kind = 'in'`)
const pendingOptin = (phone: string) =>
  psql(`INSERT INTO consent_records (restaurant_id, phone_e164, category, status, consent_grade, source) VALUES ('${RID}', '${phone}', 'marketing', 'pending', 'strong', 'whatsapp') RETURNING id`)
const consent = (id: string) => psql(`SELECT status FROM consent_records WHERE id = '${id}'`)
const consentEvents = (memberId: string) => psql(`SELECT coalesce(string_agg(type, ','), 'none') FROM events WHERE restaurant_id = '${RID}' AND member_id = '${memberId}' AND type LIKE 'consent_%'`)

d('INBOX-001 W2e: what runs during a handover (review r2 #2 ruling)', { timeout: 60_000 }, () => {
  beforeAll(() => {
    psql(`NOTIFY pgrst, 'reload schema'`)
    const publicId = randomBytes(24).toString('base64url')
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, booking_config, contact_config) VALUES
            ('${RID}', 'INBOX-001 W2e', 'inbox001-w2e-${RID}', '+85230000005', '${PNID}',
             '{"mode": "simple", "agentBooking": {"enabled": true, "publicId": "${publicId}"}}',
             '{"mode": "form", "notificationEmail": "owner@example.test", "topics": ["Private dining"]}')`)
    psql(`INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${RID}')`) // the inbox is ON for this restaurant
  })

  beforeEach(() => {
    vi.stubEnv('INBOX_ENCRYPTION_KEY', randomBytes(32).toString('base64'))
    vi.stubEnv('KAPSO_WEBHOOK_SECRET', '')
    vi.stubEnv('REDIS_URL', undefined) // no Redis: a receipt claim would run inline (queue-client.ts)
    _clearRestaurantLookupCache()
    fake = installFakeWhatsAppProviders()
    emailJobs.length = 0
    extractions.length = 0
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    _resetProviders()
    psql(`DELETE FROM inbox_conversations WHERE restaurant_id = '${RID}'; DELETE FROM booking_requests WHERE restaurant_id = '${RID}';
          DELETE FROM receipts WHERE restaurant_id = '${RID}'; DELETE FROM consent_records WHERE restaurant_id = '${RID}';
          DELETE FROM events WHERE restaurant_id = '${RID}'; DELETE FROM conversation_windows WHERE restaurant_id = '${RID}';
          DELETE FROM whatsapp_messages WHERE restaurant_id = '${RID}'; DELETE FROM members WHERE restaurant_id = '${RID}';
          DELETE FROM inbox_status_parked WHERE restaurant_id = '${RID}'; DELETE FROM inbox_enabled_restaurants WHERE restaurant_id = '${RID}';
          DELETE FROM restaurants WHERE id = '${RID}'`)
  })

  it('AC-R2-2 a receipt image is not processed: 0 receipt rows, 0 sends, no extraction, stored as an inbound inbox message', async () => {
    const phone = fakePhone()
    const memberId = insertMember(phone)
    await setInboxHandover(RID, phone, 'staff_reply')
    expect((await post(image(phone))).status).toBe(200)
    expect(receiptRows(memberId)).toBe('none')
    expect(extractions).toEqual([])
    expect(sendsTo(phone)).toEqual([])
    expect(inboundRows(phone)).toBe('image')
    expect(handover(phone)).toBe('staff_reply')
  })

  it('AC-R2-2 the same receipt image without a handover is processed as today (control)', async () => {
    const phone = fakePhone()
    const memberId = insertMember(phone)
    expect((await post(image(phone))).status).toBe(200)
    expect(receiptRows(memberId)).toBe('processing')
    expect(sendsTo(phone).length).toBeGreaterThan(0)
  })

  it('AC-R2-2 a Flow submission and a booking confirm code still change state with 0 sends', async () => {
    const phone = fakePhone()
    const id = randomUUID()
    psql(`INSERT INTO booking_requests (id, restaurant_id, phone, name, party_size, booking_date, booking_time, status, source, token, confirm_code, verify_expires_at, status_token_hash)
          VALUES ('${id}', '${RID}', '${phone}', 'Chan', 4, current_date + 1, '19:30', 'unverified', 'agent', NULL, 'J3K4H2', now() + interval '30 minutes', '${'c'.repeat(64)}')`)
    await setInboxHandover(RID, phone, 'staff_reply')
    expect((await post(flowSubmission(phone))).status).toBe(200)
    expect((await post(text(phone, 'J3K4H2'))).status).toBe(200)
    expect(emailJobs.map((j) => j.restaurantId)).toEqual([RID])
    expect(psql(`SELECT status || '|' || (confirm_code IS NULL) FROM booking_requests WHERE id = '${id}'`)).toBe('pending|true')
    expect(sendsTo(phone)).toEqual([])
  })

  it('AC-R2-2 YES to an outstanding opt-in prompt is recorded silently (opted_in + consent_granted, 0 sends)', async () => {
    const phone = fakePhone()
    const memberId = insertMember(phone)
    psql(`INSERT INTO conversation_windows (restaurant_id, phone_e164) VALUES ('${RID}', '${phone}') ON CONFLICT DO NOTHING`)
    const consentId = pendingOptin(phone)
    await setInboxHandover(RID, phone, 'staff_reply')
    expect((await post(text(phone, 'YES'))).status).toBe(200)
    expect(consent(consentId)).toBe('opted_in')
    expect(consentEvents(memberId)).toBe('consent_granted')
    expect(sendsTo(phone)).toEqual([])
    expect(logged.some((l) => l.event === 'inbox.state_handler_ran' && (l.data as { handler: string }).handler === 'optin_reply')).toBe(true)
  })

  it('AC-R2-2 NO to an outstanding opt-in prompt is recorded silently (opted_out, 0 sends)', async () => {
    const phone = fakePhone()
    insertMember(phone)
    const consentId = pendingOptin(phone)
    await setInboxHandover(RID, phone, 'staff_reply')
    expect((await post(text(phone, 'NO'))).status).toBe(200)
    expect(consent(consentId)).toBe('opted_out')
    expect(sendsTo(phone)).toEqual([])
  })

  it('AC-R2-2 YES while a receipt waits for confirmation is the receipt\'s: neither the receipt nor the consent changes, 0 sends', async () => {
    const phone = fakePhone()
    const memberId = insertMember(phone)
    psql(`INSERT INTO receipts (restaurant_id, member_id, status, pending_amount) VALUES ('${RID}', '${memberId}', 'pending_confirmation', 88)`)
    const consentId = pendingOptin(phone)
    await setInboxHandover(RID, phone, 'staff_reply')
    expect((await post(text(phone, 'YES'))).status).toBe(200)
    expect(receiptRows(memberId)).toBe('pending_confirmation')
    expect(consent(consentId)).toBe('pending')
    expect(sendsTo(phone)).toEqual([])
  })

  it('AC-R2-2 JOIN, CLAIM and a YES with no opt-in outstanding stay blocked: nothing changes, 0 sends', async () => {
    const phone = fakePhone()
    await setInboxHandover(RID, phone, 'staff_reply')
    await post(text(phone, 'JOIN'))
    await post(text(phone, 'CLAIM abc'))
    await post(text(phone, 'YES'))
    expect(psql(`SELECT count(*) FROM members WHERE restaurant_id = '${RID}' AND phone = '${phone}'`)).toBe('0')
    expect(psql(`SELECT count(*) FROM consent_records WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'`)).toBe('0')
    expect(sendsTo(phone)).toEqual([])
    expect(inboundRows(phone)).toBe('text,text,text')
  })

  it('AC-R2-2 logs carry no phone digits', () => {
    expect(JSON.stringify(logged)).not.toMatch(/999\d{8}/)
  })
})
