/**
 * INBOX-001 W2c DB INTEGRATION (code review 2026-12-10, findings 1, 3, 4, 6) through the real webhook
 * POST handler, the real staff use cases and repositories, supabase-js, PostgREST and Postgres on a
 * LOCAL Supabase. The WhatsApp provider is faked under the real port decorators (R16); FlowForge and
 * the email queue are faked at their module boundary (no network, no Redis).
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/app/api/webhooks/whatsapp/__tests__/inbox-w2c.postgrest.db.test.ts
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
const emailJobs: Array<{ restaurantId: string; submission: unknown; messageId: string }> = []
vi.mock('@/infrastructure/queue/email-queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/queue/email-queue')>()),
  addEmailJob: async (job: { restaurantId: string; submission: unknown; messageId: string }) => {
    emailJobs.push(job)
  },
}))
vi.mock('@/infrastructure/flowforge/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/flowforge/client')>()),
  submitReceiptExtraction: async () => 'ff-job-w2c',
}))

import { localSupabaseUrl } from '../../../../../../scripts/eats365-crm-setup-guard'
import { installFakeWhatsAppProviders, type FakeWhatsApp } from '@/test-utils/fake-whatsapp-provider'
import { flushInboxMirror } from '@/infrastructure/whatsapp/inbox-mirror'
import { _resetProviders, _setBaseProvidersForTest } from '@/infrastructure/whatsapp/provider-factory'
import { sendTextMessage } from '@/infrastructure/whatsapp/messaging'
import { _clearRestaurantLookupCache, setInboxHandover } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import { recordInboxStaffSend } from '@/infrastructure/supabase/repositories/inbox-message-repository'
import { staffInboxStore } from '@/infrastructure/supabase/repositories/inbox-staff-repository'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { sendStaffText } from '@/application/inbox/send-staff-message'
import { agentWorkerDeps } from '@/application/agent/agent-deps'
import { processAgentReply } from '@/application/agent/process-agent-reply'
import { FakeAgentModel, okModel } from '@/application/__tests__/agent-fakes'
import { resolveAgentConfig } from '@/domain/value-objects/agent-config'
import { POST } from '../route'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

const PNID = `6${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 1e4)}`
const RID = randomUUID()
const CODE = 'H2J3K4'
// +999 is an unassigned country code: these numbers can never belong to anyone (the repo is public).
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const nowSeconds = () => String(Math.floor(Date.now() / 1000))

function v2(phone: string, message: Record<string, unknown>, id = `wamid.${randomUUID()}`) {
  return {
    message: { id, from: phone.slice(1), timestamp: nowSeconds(), kapso: { direction: 'inbound' }, ...message },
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
        response_json: JSON.stringify({ flow_token: `cf.v1.${RID}.w2c`, clientName: 'Diner Test', clientWhatsapp: phone, topic: 'Private dining' }),
      },
    },
  })
/** A Meta envelope that carries only delivery receipts. */
function receipts(phone: string, items: Array<{ id: string; status: string; error?: { code: number; title: string } }>) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      metadata: { phone_number_id: PNID },
      statuses: items.map((s) => ({ id: s.id, status: s.status, timestamp: nowSeconds(), recipient_id: phone.slice(1), ...(s.error ? { errors: [s.error] } : {}) })),
    } }] }],
  }
}
const UNDELIVERABLE = { code: 131026, title: 'Message undeliverable' }

async function post(payload: unknown) {
  const res = await POST(new NextRequest('http://localhost/api/webhooks/whatsapp', { method: 'POST', body: JSON.stringify(payload), headers: { 'content-type': 'application/json' } }))
  await flushInboxMirror()
  return res
}

let fake: FakeWhatsApp
const sendsTo = (phone: string) => fake.sends.filter((s) => s.to.replace(/\D/g, '') === phone.slice(1))
const handover = (phone: string) =>
  psql(`SELECT coalesce((SELECT coalesce(handoff_reason, 'none') FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'), 'no-conversation')`)
const conversationId = (phone: string) => psql(`SELECT id FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'`)
const outRow = (providerMessageId: string) =>
  psql(`SELECT coalesce((SELECT status || '|' || coalesce(status_error, '-') || '|' || automated FROM inbox_messages
         WHERE restaurant_id = '${RID}' AND provider_message_id = '${providerMessageId}'), 'no-row')`)
const insertMember = (phone: string) => psql(`INSERT INTO members (restaurant_id, phone, name, status) VALUES ('${RID}', '${phone}', 'Diner', 'active') RETURNING id`)

d('INBOX-001 W2c on a real Supabase', { timeout: 60_000 }, () => {
  beforeAll(() => {
    psql(`NOTIFY pgrst, 'reload schema'`)
    const publicId = randomBytes(24).toString('base64url')
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, booking_config, contact_config) VALUES
            ('${RID}', 'INBOX-001 W2c', 'inbox001-w2c-${RID}', '+85230000003', '${PNID}',
             '{"mode": "simple", "agentBooking": {"enabled": true, "publicId": "${publicId}"}}',
             '{"mode": "form", "notificationEmail": "owner@example.test", "topics": ["Private dining"]}')`)
    psql(`INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${RID}')`) // W2d: inbox switched on (migration 113)
  })

  beforeEach(() => {
    vi.stubEnv('INBOX_ENCRYPTION_KEY', randomBytes(32).toString('base64'))
    vi.stubEnv('KAPSO_WEBHOOK_SECRET', '')
    vi.stubEnv('REDIS_URL', undefined) // no Redis: the receipt claim runs inline (queue-client.ts)
    _clearRestaurantLookupCache()
    fake = installFakeWhatsAppProviders()
    logged.length = 0
    emailJobs.length = 0
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    _resetProviders()
    psql(`DELETE FROM agent_silences WHERE restaurant_id = '${RID}'; DELETE FROM agent_messages WHERE restaurant_id = '${RID}';
          DELETE FROM inbox_conversations WHERE restaurant_id = '${RID}'; DELETE FROM booking_requests WHERE restaurant_id = '${RID}';
          DELETE FROM receipts WHERE restaurant_id = '${RID}'; DELETE FROM consent_records WHERE restaurant_id = '${RID}';
          DELETE FROM events WHERE restaurant_id = '${RID}'; DELETE FROM conversation_windows WHERE restaurant_id = '${RID}';
          DELETE FROM whatsapp_messages WHERE restaurant_id = '${RID}'; DELETE FROM members WHERE restaurant_id = '${RID}';
          DELETE FROM restaurants WHERE id = '${RID}'`)
    if (psql(`SELECT to_regclass('public.inbox_status_parked') IS NOT NULL`) === 't') psql(`DELETE FROM inbox_status_parked WHERE restaurant_id = '${RID}'`)
  })

  describe('AC-F1 handoff_to_staff hands over to the inbox only in auto', () => {
    async function runHandoff(phone: string, mode: 'shadow' | 'auto') {
      const messageRowId = psql(`INSERT INTO agent_messages (restaurant_id, phone, role, text, wamid) VALUES ('${RID}', '${phone}', 'user', 'can I speak to someone', 'wamid.${randomUUID()}') RETURNING id`)
      const sent: string[] = []
      const deps = {
        ...agentWorkerDeps(async () => true, () => {}),
        getConfig: async () => ({ ok: true as const, config: resolveAgentConfig({ mode, enabledTools: ['handoff_to_staff'], failureAction: 'menu' }) }),
        model: new FakeAgentModel([
          async (req) => {
            await req.executeTool('handoff_to_staff', {})
            return okModel('Staff will follow up.', ['handoff_to_staff'])
          },
        ]),
        isWindowOpen: async () => true,
        sendText: async (_pnid: string, to: string) => (sent.push(to), { ok: true, kapsoMessageId: `wamid.${randomUUID()}`, raw: null }),
      }
      const outcome = await processAgentReply(deps, { restaurantId: RID, phone, messageRowId, admittedMode: mode })
      return { outcome, sent }
    }

    it('AC-F1 shadow run → agent silence row written, inbox handover NOT set, the next JOIN gets the normal bot reply', async () => {
      const phone = fakePhone()
      const { outcome, sent } = await runHandoff(phone, 'shadow')
      expect(outcome).toBe('shadow_draft')
      expect(sent).toEqual([])
      expect(psql(`SELECT count(*) FROM agent_silences WHERE restaurant_id = '${RID}' AND phone = '${phone}'`)).toBe('1')
      expect(handover(phone)).toBe('no-conversation')
      expect((await post(text(phone, 'JOIN'))).status).toBe(200)
      expect(sendsTo(phone).length).toBeGreaterThan(0)
      expect(handover(phone)).toBe('none')
    })

    it('AC-F1 auto run → agent silence row and inbox handover (reason agent), unchanged', async () => {
      const phone = fakePhone()
      const { outcome, sent } = await runHandoff(phone, 'auto')
      expect(outcome).toBe('sent')
      expect(sent).toEqual([phone])
      expect(psql(`SELECT count(*) FROM agent_silences WHERE restaurant_id = '${RID}' AND phone = '${phone}'`)).toBe('1')
      expect(handover(phone)).toBe('agent')
    })
  })

  describe('AC-F3 state-changing handlers run during handover, every bot message suppressed', () => {
    it('AC-F3 a booking confirm code promotes the booking; 0 sends', async () => {
      const phone = fakePhone()
      const id = randomUUID()
      psql(`INSERT INTO booking_requests (id, restaurant_id, phone, name, party_size, booking_date, booking_time, status, source, token, confirm_code, verify_expires_at, status_token_hash)
            VALUES ('${id}', '${RID}', '${phone}', 'Chan', 4, current_date + 1, '19:30', 'unverified', 'agent', NULL, '${CODE}', now() + interval '30 minutes', '${'a'.repeat(64)}')`)
      await setInboxHandover(RID, phone, 'staff_reply')
      expect((await post(text(phone, CODE))).status).toBe(200)
      expect(psql(`SELECT status || '|' || (confirm_code IS NULL) FROM booking_requests WHERE id = '${id}'`)).toBe('pending|true')
      expect(sendsTo(phone)).toEqual([])
      expect(handover(phone)).toBe('staff_reply')
    })

    // W2e (code review r2 #2, main ruling): a receipt needs a dialogue the bot may not hold during a
    // handover, so it is no longer processed; it stays an inbound inbox message (inbox-w2e DB test).
    it('AC-F3 (changed by the W2e ruling) a receipt image creates no points claim; 0 sends', async () => {
      const phone = fakePhone()
      const memberId = insertMember(phone)
      await setInboxHandover(RID, phone, 'staff_reply')
      expect((await post(image(phone))).status).toBe(200)
      expect(psql(`SELECT count(*) FROM receipts WHERE restaurant_id = '${RID}' AND member_id = '${memberId}'`)).toBe('0')
      expect(sendsTo(phone)).toEqual([])
    })

    it('AC-F3 a Flow contact-form submission is stored (notification queued); 0 sends', async () => {
      const phone = fakePhone()
      await setInboxHandover(RID, phone, 'staff_reply')
      expect((await post(flowSubmission(phone))).status).toBe(200)
      expect(emailJobs.map((j) => [j.restaurantId, j.submission])).toEqual([[RID, { clientName: 'Diner Test', clientWhatsapp: phone, topic: 'Private dining' }]])
      expect(sendsTo(phone)).toEqual([])
    })

    it('AC-F3 plain text and a menu request still get nothing and change nothing', async () => {
      const phone = fakePhone()
      await setInboxHandover(RID, phone, 'staff_reply')
      await post(text(phone, 'what time do you open?'))
      await post(text(phone, 'HELP'))
      await post(text(phone, 'MENU'))
      expect(sendsTo(phone)).toEqual([])
      expect(emailJobs).toEqual([])
      expect(psql(`SELECT count(*) FROM receipts WHERE restaurant_id = '${RID}' AND member_id IN (SELECT id FROM members WHERE phone = '${phone}')`)).toBe('0')
    })

    it('AC-F3 with no handover the same confirm code gets its normal replies (suppression is scoped to the handed-over message)', async () => {
      const phone = fakePhone()
      const id = randomUUID()
      psql(`INSERT INTO booking_requests (id, restaurant_id, phone, name, party_size, booking_date, booking_time, status, source, token, confirm_code, verify_expires_at, status_token_hash)
            VALUES ('${id}', '${RID}', '${phone}', 'Chan', 2, current_date + 1, '19:00', 'unverified', 'agent', NULL, 'K4H2J3', now() + interval '30 minutes', '${'b'.repeat(64)}')`)
      await post(text(phone, 'K4H2J3'))
      expect(psql(`SELECT status FROM booking_requests WHERE id = '${id}'`)).toBe('pending')
      expect(sendsTo(phone).length).toBeGreaterThan(0)
    })

    it('AC-F3 logs carry no phone digits', () => {
      expect(JSON.stringify(logged.filter((l) => l.event.startsWith('inbox.')))).not.toMatch(/\+?999\d{8}/)
    })
  })

  describe('AC-F4 a receipt that arrives before its outbound row is applied once the row is recorded', () => {
    it('AC-F4 staff send: delivered then failed processed before the row → the row ends failed with the error', async () => {
      const phone = fakePhone()
      await post(text(phone, 'is there a table at 8?'))
      const cid = conversationId(phone)
      const base = staffInboxDeps()
      let wamid = ''
      const deps = {
        ...base,
        sender: {
          ...base.sender,
          sendText: async (target: Parameters<typeof base.sender.sendText>[0], body: string) => {
            const result = await base.sender.sendText(target, body)
            wamid = result.kapsoMessageId ?? ''
            await post(receipts(phone, [{ id: wamid, status: 'delivered' }, { id: wamid, status: 'failed', error: UNDELIVERABLE }]))
            expect(outRow(wamid)).toBe('no-row')
            return result
          },
        },
      }
      const outcome = await sendStaffText(deps, { userId: randomUUID(), restaurantId: RID }, cid, 'Yes, 8pm is free.')
      expect(outcome.ok).toBe(true)
      expect(outRow(wamid)).toBe('failed|131026 Message undeliverable|false')
    })

    it('AC-F4 automated mirror: delivered then failed processed before the mirror row → the row ends failed with the error', async () => {
      const phone = fakePhone()
      let wamid = ''
      _setBaseProvidersForTest({
        templates: fake.templates,
        messaging: {
          ...fake.messaging,
          sendText: async (pnid, to, body) => {
            const result = await fake.messaging.sendText(pnid, to, body)
            wamid = result.kapsoMessageId ?? ''
            await post(receipts(phone, [{ id: wamid, status: 'delivered' }, { id: wamid, status: 'failed', error: UNDELIVERABLE }]))
            return result
          },
        },
      })
      expect((await sendTextMessage(PNID, phone.slice(1), 'Your table is ready.')).ok).toBe(true)
      await flushInboxMirror()
      expect(outRow(wamid)).toBe('failed|131026 Message undeliverable|true')
    })

    it('AC-F4 automated mirror: delivered then read before the row → read (forward-only)', async () => {
      const phone = fakePhone()
      let wamid = ''
      _setBaseProvidersForTest({
        templates: fake.templates,
        messaging: {
          ...fake.messaging,
          sendText: async (pnid, to, body) => {
            const result = await fake.messaging.sendText(pnid, to, body)
            wamid = result.kapsoMessageId ?? ''
            await post(receipts(phone, [{ id: wamid, status: 'read' }, { id: wamid, status: 'delivered' }]))
            return result
          },
        },
      })
      await sendTextMessage(PNID, phone.slice(1), 'See you tonight.')
      await flushInboxMirror()
      expect(outRow(wamid)).toBe('read|-|true')
    })

    it('AC-F4 a receipt for an id that never appears changes no inbox row', async () => {
      const phone = fakePhone()
      await post(text(phone, 'hello'))
      const snapshot = () => psql(`SELECT md5(coalesce(string_agg(id || ':' || coalesce(status, '-') || ':' || coalesce(status_error, '-'), ',' ORDER BY id), '')) FROM inbox_messages WHERE restaurant_id = '${RID}'`)
      const before = snapshot()
      expect((await post(receipts(phone, [{ id: `wamid.never-${randomUUID()}`, status: 'failed', error: UNDELIVERABLE }]))).status).toBe(200)
      expect(snapshot()).toBe(before)
    })
  })

  describe('AC-F6 only a staff send that went out sets handover', () => {
    it('AC-F6 a failed staff send leaves handoff_at NULL; a successful retry of it sets handover (staff_reply)', async () => {
      const phone = fakePhone()
      await post(text(phone, 'hello'))
      const cid = conversationId(phone)
      expect(handover(phone)).toBe('none')
      const messageId = await recordInboxStaffSend({
        restaurantId: RID, conversationId: cid, authorUserId: randomUUID(), sentAtIso: new Date().toISOString(), providerMessageId: null,
        messageType: 'text', body: null, templateName: null, status: 'failed', statusError: '131026 Message undeliverable',
      })
      expect(messageId).not.toBeNull()
      expect(psql(`SELECT (handoff_at IS NULL) || '|' || coalesce(handoff_reason, '-') FROM inbox_conversations WHERE id = '${cid}'`)).toBe('true|-')
      const claim = await staffInboxStore.claimRetry(RID, cid, messageId as string)
      expect(claim).not.toBeNull()
      expect(await staffInboxStore.finishRetry(RID, messageId as string, claim!.claimedAt, { status: 'sent', providerMessageId: `wamid.${randomUUID()}`, statusError: null })).toBe(true)
      expect(psql(`SELECT (handoff_at IS NULL) || '|' || coalesce(handoff_reason, '-') FROM inbox_conversations WHERE id = '${cid}'`)).toBe('false|staff_reply')
    })

    it('AC-F6 a retry that fails again still sets no handover', async () => {
      const phone = fakePhone()
      await post(text(phone, 'hello'))
      const cid = conversationId(phone)
      const messageId = (await recordInboxStaffSend({
        restaurantId: RID, conversationId: cid, authorUserId: randomUUID(), sentAtIso: new Date().toISOString(), providerMessageId: null,
        messageType: 'text', body: null, templateName: null, status: 'failed', statusError: '131000 Something went wrong',
      })) as string
      const claim = await staffInboxStore.claimRetry(RID, cid, messageId)
      await staffInboxStore.finishRetry(RID, messageId, claim!.claimedAt, { status: 'failed', providerMessageId: null, statusError: '131000 Something went wrong' })
      expect(handover(phone)).toBe('none')
    })
  })
})
