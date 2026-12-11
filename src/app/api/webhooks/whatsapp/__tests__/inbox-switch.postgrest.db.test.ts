/**
 * INBOX-001 W2d (spec O7): the per-restaurant inbox switch, through the real
 * webhook POST handler, supabase-js, PostgREST and Postgres on a LOCAL Supabase
 * with the WhatsApp provider faked under the real decorators (R16).
 *
 *   AC-OFF       a restaurant whose switch is off behaves as develop at 7fc8a240.
 *   AC-READFAIL  the switch read errors → the restaurant is treated off, one
 *                ids-only log line, no throw, the diner gets today's reply.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/app/api/webhooks/whatsapp/__tests__/inbox-switch.postgrest.db.test.ts
 *
 * Fake data only (+999 phones); cleanup deletes only the restaurants this run created.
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

import { localSupabaseUrl } from '../../../../../../scripts/eats365-crm-setup-guard'
import { installFakeWhatsAppProviders, assertFakeProviders, type FakeWhatsApp } from '@/test-utils/fake-whatsapp-provider'
import { flushInboxMirror } from '@/infrastructure/whatsapp/inbox-mirror'
import { _resetProviders } from '@/infrastructure/whatsapp/provider-factory'
import { _clearRestaurantLookupCache } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import { sendWhatsAppTemplateMessage } from '@/application/send-template-message'
import { agentWorkerDeps } from '@/application/agent/agent-deps'
import { createAgentToolExecutor } from '@/application/agent/agent-tools'
import { buildWhatsAppTemplate } from '@/test-utils'
import { POST } from '../route'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()
const switchTableExists = () => psql(`SELECT to_regclass('public.inbox_enabled_restaurants') IS NOT NULL`) === 't'

// Two restaurants on their own numbers, both AI off with a contact redirect (today's handleContact is a CTA send).
// OFF: no switch row (the default). ON: switched on inside the tests that need it.
const PNID_OFF = `5${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 1e4)}`
const PNID_ON = `4${PNID_OFF.slice(1)}`
const R_OFF = randomUUID()
const R_ON = randomUUID()
const RESUBSCRIBED = ["You'll get our promotions again. Reply STOP anytime to stop.", '已重新接收推廣訊息。回覆 STOP 可隨時停止。']
const ACKS = ['已轉交我們的同事，他們會盡快在此回覆你。', "We've passed you to our team; they'll reply here."]
// +999 is an unassigned country code: these numbers can never belong to anyone (the repo is public).
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const nowSeconds = () => String(Math.floor(Date.now() / 1000))

function v2(pnid: string, phone: string, message: Record<string, unknown>) {
  return {
    message: { id: `wamid.${randomUUID()}`, from: phone.slice(1), timestamp: nowSeconds(), kapso: { direction: 'inbound' }, ...message },
    conversation: { contact_name: 'Diner Test', phone_number_id: pnid },
    phone_number_id: pnid,
  }
}
const at = (pnid: string) => ({
  text: (phone: string, body: string) => v2(pnid, phone, { type: 'text', text: { body } }),
  tap: (phone: string) => v2(pnid, phone, { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'CONTACT', title: 'Contact us' } } }),
})
const off = at(PNID_OFF)
const on = at(PNID_ON)

async function post(payload: unknown) {
  const res = await POST(new NextRequest('http://localhost/api/webhooks/whatsapp', { method: 'POST', body: JSON.stringify(payload), headers: { 'content-type': 'application/json' } }))
  await flushInboxMirror()
  return res
}

let fake: FakeWhatsApp
const sendsTo = (phone: string) => fake.sends.filter((s) => s.to.replace(/\D/g, '') === phone.slice(1))
const methodsTo = (phone: string) => sendsTo(phone).map((s) => s.method)
const textsTo = (phone: string) => fake.texts.filter((t) => t.to.replace(/\D/g, '') === phone.slice(1)).map((t) => t.body)
const inboxRows = (rid: string) =>
  psql(`SELECT (SELECT count(*) FROM inbox_conversations WHERE restaurant_id = '${rid}') || '|' || (SELECT count(*) FROM inbox_messages WHERE restaurant_id = '${rid}')`)
/** What develop answers to free text at an AI-off restaurant (the fallback menu), from a fresh phone. */
async function todaysUnknownReply(pnid: string): Promise<string[]> {
  const control = fakePhone()
  await post(at(pnid).text(control, 'what time do you open?'))
  return methodsTo(control)
}

d('INBOX-001 W2d per-restaurant inbox switch on a real Supabase', { timeout: 60_000 }, () => {
  beforeAll(() => {
    psql(`NOTIFY pgrst, 'reload schema'`)
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, redirect_number, agent_config) VALUES
            ('${R_OFF}', 'INBOX-001 W2d switch off', 'inbox001-w2d-off-${R_OFF}', '+85230000004', '${PNID_OFF}', '+99900000099', '{"mode": "off"}'),
            ('${R_ON}', 'INBOX-001 W2d switch on', 'inbox001-w2d-on-${R_ON}', '+85230000005', '${PNID_ON}', '+99900000099', '{"mode": "off"}')`)
  })

  beforeEach(() => {
    vi.stubEnv('INBOX_ENCRYPTION_KEY', randomBytes(32).toString('base64'))
    vi.stubEnv('KAPSO_WEBHOOK_SECRET', '')
    _clearRestaurantLookupCache()
    fake = installFakeWhatsAppProviders()
    assertFakeProviders(fake) // R16: no test below can reach Kapso
    logged.length = 0
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    _resetProviders()
    if (switchTableExists()) psql(`GRANT SELECT ON inbox_enabled_restaurants TO service_role`)
    for (const rid of [R_OFF, R_ON]) {
      psql(`DELETE FROM agent_silences WHERE restaurant_id = '${rid}'; DELETE FROM inbox_conversations WHERE restaurant_id = '${rid}';
            DELETE FROM inbox_status_parked WHERE restaurant_id = '${rid}';
            DELETE FROM consent_records WHERE restaurant_id = '${rid}'; DELETE FROM events WHERE restaurant_id = '${rid}';
            DELETE FROM conversation_windows WHERE restaurant_id = '${rid}'; DELETE FROM whatsapp_messages WHERE restaurant_id = '${rid}';
            DELETE FROM agent_messages WHERE restaurant_id = '${rid}';
            DELETE FROM members WHERE restaurant_id = '${rid}'; DELETE FROM restaurants WHERE id = '${rid}'`)
    }
  })

  describe('AC-OFF a switched-off restaurant behaves as develop', () => {
    it.each(['staff', '人工'])('typed %s gets today\'s reply, not the handover acknowledgement', async (keyword) => {
      const today = await todaysUnknownReply(PNID_OFF)
      expect(today.length).toBeGreaterThan(0)
      const phone = fakePhone()
      expect((await post(off.text(phone, keyword))).status).toBe(200)
      expect(methodsTo(phone)).toEqual(today)
      expect(textsTo(phone).filter((t) => ACKS.includes(t))).toEqual([])
      expect(inboxRows(R_OFF)).toBe('0|0')
    })

    it('客服 gets the CONTACT reply (the redirect CTA), as before W1', async () => {
      const phone = fakePhone()
      await post(off.text(phone, '客服'))
      expect(methodsTo(phone)).toEqual(['sendCtaUrlButton'])
      expect(textsTo(phone)).toEqual([])
    })

    // W2f: a switched-off restaurant answers START exactly as develop with WAQ-015.
    it.each(['START', '訂閱'])('%s after STOP gets the WAQ-015 resubscribed reply and re-opts in', async (keyword) => {
      const phone = fakePhone()
      psql(`INSERT INTO members (restaurant_id, phone, name, status) VALUES ('${R_OFF}', '${phone}', 'Diner', 'unsubscribed');
            INSERT INTO consent_records (restaurant_id, phone_e164, category, status, source, revoked_at) VALUES ('${R_OFF}', '${phone}', 'marketing', 'opted_out', 'whatsapp', now())`)
      expect((await post(off.text(phone, keyword))).status).toBe(200)
      expect(methodsTo(phone)).toEqual(['sendText'])
      expect(RESUBSCRIBED).toContain(textsTo(phone)[0])
      expect(psql(`SELECT string_agg(status, ',') FROM consent_records WHERE restaurant_id = '${R_OFF}' AND phone_e164 = '${phone}' AND category = 'marketing' AND status <> 'opted_out'`)).toBe('opted_in')
      expect(psql(`SELECT status FROM members WHERE restaurant_id = '${R_OFF}' AND phone = '${phone}'`)).toBe('active')
      expect(inboxRows(R_OFF)).toBe('0|0')
    })

    it('contact-us at AI mode off (typed CONTACT and a tap) runs handleContact', async () => {
      const phone = fakePhone()
      await post(off.text(phone, 'CONTACT'))
      await post(off.tap(phone))
      expect(methodsTo(phone)).toEqual(['sendCtaUrlButton', 'sendCtaUrlButton'])
      expect(textsTo(phone)).toEqual([])
    })

    it('handoff_to_staff in an auto run writes only the agent silence row', async () => {
      const phone = fakePhone()
      const deps = agentWorkerDeps(vi.fn(), () => {})
      // As the worker wires the tool in an auto run (process-agent-reply.ts callModel).
      const silences = { silenceUntil: async (key: { restaurantId: string; phone: string }, until: string) => {
        await deps.silences.silenceUntil(key, until)
        await deps.handOverToInbox(key)
      } }
      const run = createAgentToolExecutor({
        key: { restaurantId: R_OFF, phone }, enabledTools: ['handoff_to_staff'], agentMode: 'auto', handoffSilenceHours: 12,
        now: () => new Date(), data: deps.toolData, silences, booking: null,
      })
      expect(await run('handoff_to_staff', {})).toMatchObject({ handedOff: true })
      expect(psql(`SELECT count(*) FROM agent_silences WHERE restaurant_id = '${R_OFF}' AND phone = '${phone}'`)).toBe('1')
      expect(psql(`SELECT count(*) FROM inbox_conversations WHERE restaurant_id = '${R_OFF}' AND phone_e164 = '${phone}'`)).toBe('0')
      expect(await deps.inboxHandoverActive({ restaurantId: R_OFF, phone })).toBe(false)
    })

    it('an inbound and an automated send leave 0 rows in the inbox tables', async () => {
      const phone = fakePhone()
      await post(off.text(phone, 'hello'))
      expect(sendsTo(phone).length).toBeGreaterThan(0) // the fallback menu went out (an automated send)
      const result = await sendWhatsAppTemplateMessage({ phoneNumberId: PNID_OFF, to: phone, template: buildWhatsAppTemplate({ name: 'inbox_w2d_promo' }), paramValues: { customer_name: 'Diner' } })
      expect(result.ok).toBe(true)
      await flushInboxMirror()
      expect(inboxRows(R_OFF)).toBe('0|0')
    })

    it('a delivery receipt (Meta and Kapso v2 shapes) leaves 0 parked rows', async () => {
      const phone = fakePhone()
      const id = `wamid.${randomUUID()}`
      await post({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ value: { metadata: { phone_number_id: PNID_OFF }, statuses: [{ id, status: 'delivered', timestamp: nowSeconds(), recipient_id: phone.slice(1) }] } }] }],
      })
      await post({
        message: { id: `wamid.${randomUUID()}`, timestamp: nowSeconds(), type: 'text', to: phone.slice(1), text: { body: 'x' },
          kapso: { direction: 'outbound', status: 'failed', statuses: [{ id: `wamid.${randomUUID()}`, status: 'failed', timestamp: nowSeconds(), recipient_id: phone.slice(1) }] } },
        conversation: { phone_number: phone.slice(1), phone_number_id: PNID_OFF },
        phone_number_id: PNID_OFF,
      })
      expect(psql(`SELECT count(*) FROM inbox_status_parked WHERE restaurant_id = '${R_OFF}'`)).toBe('0')
      expect(inboxRows(R_OFF)).toBe('0|0')
    })

    it('the prune run leaves its whatsapp_messages text intact (rolled back)', () => {
      const wa = randomUUID()
      const out = psql(`BEGIN;
        INSERT INTO whatsapp_messages (id, restaurant_id, phone_e164, direction, category, message_type, content_preview, raw_send_response, raw_status_payload, status, queued_at)
          VALUES ('${wa}', '${R_OFF}', '${fakePhone()}', 'outbound', 'utility', 'text', 'old text', '{"a":1}', '{"b":2}', 'delivered', now() - interval '120 days');
        SELECT count(*) FROM run_inbox_prune(90, 12);
        SELECT 'wa=' || coalesce(content_preview, 'null') || '/' || coalesce(raw_send_response::text, 'null') || '/' || coalesce(raw_status_payload::text, 'null') FROM whatsapp_messages WHERE id = '${wa}';
        ROLLBACK;`)
      expect(out).toContain('wa=old text/{"a": 1}/{"b": 2}')
    })
  })

  describe('AC-ON contrast: a switched-on restaurant gets the inbox behaviour', () => {
    it('ON: 人工 hands over with the one acknowledgement and stores the inbound', async () => {
      psql(`INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${R_ON}') ON CONFLICT DO NOTHING`)
      const phone = fakePhone()
      await post(on.text(phone, '人工'))
      expect(textsTo(phone)).toEqual([ACKS[0]])
      expect(psql(`SELECT handoff_reason FROM inbox_conversations WHERE restaurant_id = '${R_ON}' AND phone_e164 = '${phone}'`)).toBe('keyword')
    })

    it('ON: the prune run purges its old whatsapp_messages text (rolled back)', () => {
      const wa = randomUUID()
      const out = psql(`BEGIN;
        INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${R_ON}') ON CONFLICT DO NOTHING;
        INSERT INTO whatsapp_messages (id, restaurant_id, phone_e164, direction, category, message_type, content_preview, status, queued_at)
          VALUES ('${wa}', '${R_ON}', '${fakePhone()}', 'outbound', 'utility', 'text', 'old text', 'delivered', now() - interval '120 days');
        SELECT count(*) FROM run_inbox_prune(90, 12);
        SELECT 'wa=' || coalesce(content_preview, 'null') FROM whatsapp_messages WHERE id = '${wa}';
        ROLLBACK;`)
      expect(out).toContain('wa=null')
    })
  })

  describe('AC-READFAIL the switch read errors', () => {
    it('treated off: no throw, today\'s reply, one ids-only log line, nothing stored', async () => {
      psql(`INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${R_ON}') ON CONFLICT DO NOTHING`)
      const today = await todaysUnknownReply(PNID_ON)
      const phone = fakePhone()
      const before = inboxRows(R_ON)
      logged.length = 0
      const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
      psql(`REVOKE SELECT ON inbox_enabled_restaurants FROM service_role`)
      let status: number
      try {
        status = (await post(on.text(phone, '人工'))).status
      } finally {
        psql(`GRANT SELECT ON inbox_enabled_restaurants TO service_role`)
      }
      const consoleLines = JSON.stringify(spies.map((s) => s.mock.calls))
      for (const s of spies) s.mockRestore()
      expect(status).toBe(200)
      expect(methodsTo(phone)).toEqual(today)
      expect(textsTo(phone).filter((t) => ACKS.includes(t))).toEqual([])
      expect(inboxRows(R_ON)).toBe(before)
      const failures = logged.filter((l) => l.event === 'inbox.switch_read_failed')
      expect(failures).toEqual([{ level: 'error', event: 'inbox.switch_read_failed', data: { restaurantId: R_ON, error: 'inbox.switch_read failed: 42501' } }])
      expect(JSON.stringify(logged)).not.toContain(phone.slice(1))
      expect(consoleLines).not.toContain(phone.slice(1))
    })
  })
})
