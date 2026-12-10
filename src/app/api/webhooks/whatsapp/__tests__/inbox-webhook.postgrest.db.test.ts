/**
 * INBOX-001 DB INTEGRATION through the real webhook POST handler, supabase-js,
 * PostgREST and Postgres on a LOCAL Supabase, with the WhatsApp provider faked
 * under the real inbox decorator (R16): AC-R3 (key unset), AC-R4 ingest,
 * AC-R6 handover silence (red first), AC-R9 automated mirroring, AC-R10 logs,
 * and W2b AC-10b (contact-us hands over when the AI is off; one acknowledgement).
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/app/api/webhooks/whatsapp/__tests__/inbox-webhook.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. The key is generated per run.
 * Fake data only; cleanup deletes only the restaurants this run created.
 */
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { randomBytes, randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const logged: unknown[] = []
vi.mock('@/infrastructure/logging/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/logging/logger')>()),
  createWebhookLogger: () => (level: string, event: string, data: unknown) => logged.push({ level, event, data }),
}))

import { localSupabaseUrl } from '../../../../../../scripts/eats365-crm-setup-guard'
import { installFakeWhatsAppProviders, assertFakeProviders, type FakeWhatsApp } from '@/test-utils/fake-whatsapp-provider'
import { flushInboxMirror } from '@/infrastructure/whatsapp/inbox-mirror'
import { _resetProviders } from '@/infrastructure/whatsapp/provider-factory'
import {
  _clearRestaurantLookupCache,
  isInboxHandoverActive,
  resolveInboxConversation,
  setInboxHandover,
} from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import { recordInboxStaffSend } from '@/infrastructure/supabase/repositories/inbox-message-repository'
import { resetInboxCipherWarning } from '@/application/inbox/inbox-cipher'
import { sendWhatsAppTemplateMessage } from '@/application/send-template-message'
import { agentWorkerDeps } from '@/application/agent/agent-deps'
import { createAgentToolExecutor } from '@/application/agent/agent-tools'
import { buildWhatsAppTemplate } from '@/test-utils'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import { POST } from '../route'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

const SENTINEL = `SENTINEL-${randomUUID()}`
const PNID = `9${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 1e4)}`
const RID = randomUUID()
// +999 is an unassigned country code: these numbers can never belong to anyone (the repo is public).
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const nowSeconds = () => String(Math.floor(Date.now() / 1000))

/** A Kapso v2 inbound (the production shape): one message per POST. */
function v2(phone: string, message: Record<string, unknown>, id = `wamid.${randomUUID()}`, pnid = PNID) {
  return {
    message: { id, from: phone.slice(1), timestamp: nowSeconds(), kapso: { direction: 'inbound' }, ...message },
    conversation: { contact_name: 'Diner Test', phone_number_id: pnid },
    phone_number_id: pnid,
  }
}
const text = (phone: string, body: string) => v2(phone, { type: 'text', text: { body } })

async function post(payload: unknown) {
  const res = await POST(new NextRequest('http://localhost/api/webhooks/whatsapp', { method: 'POST', body: JSON.stringify(payload), headers: { 'content-type': 'application/json' } }))
  await flushInboxMirror()
  return res
}

const conversation = (phone: string) =>
  psql(`SELECT coalesce((SELECT id || '|' || unread_count || '|' || (handoff_at IS NOT NULL) FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'), '')`)
const messages = (phone: string, where = 'true') =>
  psql(`SELECT string_agg(m.kind || ':' || m.message_type || ':' || m.automated || ':' || coalesce(m.template_name, '-') || ':' || (m.body_ciphertext IS NOT NULL), ',' ORDER BY m.arrival_seq)
        FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id
        WHERE m.restaurant_id = '${RID}' AND c.phone_e164 = '${phone}' AND ${where}`)

let fake: FakeWhatsApp
const sendsTo = (phone: string) => fake.sends.filter((s) => s.to.replace(/\D/g, '') === phone.slice(1))
const textsTo = (phone: string) => fake.texts.filter((t) => t.to.replace(/\D/g, '') === phone.slice(1)).map((t) => t.body)

// W2b (O4): two more restaurants on their own numbers, both with a contact redirect, so today's
// handleContact is visible as a CTA send. OFF = agent mode off (the default); ON = agent mode auto.
const PNID_OFF = `8${PNID.slice(1)}`
const PNID_ON = `7${PNID.slice(1)}`
const RID_OFF = randomUUID()
const RID_ON = randomUUID()
const ZH_ACK = '已轉交我們的同事，他們會盡快在此回覆你。'
const EN_ACK = "We've passed you to our team; they'll reply here."
const at = (pnid: string) => ({
  text: (phone: string, body: string) => v2(phone, { type: 'text', text: { body } }, undefined, pnid),
  tap: (phone: string) => v2(phone, { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'CONTACT', title: 'Contact us' } } }, undefined, pnid),
})
const off = at(PNID_OFF)
const on = at(PNID_ON)
const handover = (rid: string, phone: string) =>
  psql(`SELECT coalesce((SELECT coalesce(handoff_reason, 'none') FROM inbox_conversations WHERE restaurant_id = '${rid}' AND phone_e164 = '${phone}'), 'no-conversation')`)
/** The inbox thread's automated out rows for this diner, decrypted with this run's key. */
function automatedOutTexts(rid: string, phone: string): string[] {
  const keyring = InboxKeyring.fromKeys(Buffer.from(process.env.INBOX_ENCRYPTION_KEY ?? '', 'base64'))
  const rows = psql(`SELECT coalesce(string_agg(m.body_key_id || '~' || m.body_ciphertext, '|' ORDER BY m.arrival_seq), '')
                     FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id
                     WHERE m.restaurant_id = '${rid}' AND c.phone_e164 = '${phone}' AND m.kind = 'out' AND m.automated`)
  return rows === '' ? [] : rows.split('|').map((r) => { const [keyId, ciphertext] = r.split('~'); return keyring.open({ keyId, ciphertext }) })
}

d('INBOX-001 through the webhook on a real Supabase', { timeout: 60_000 }, () => {
  beforeAll(() => {
    psql(`NOTIFY pgrst, 'reload schema'`)
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id) VALUES ('${RID}', 'INBOX-001 webhook', 'inbox001-wh-${RID}', '+85230000000', '${PNID}')`)
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, redirect_number, agent_config) VALUES
            ('${RID_OFF}', 'INBOX-001 W2b AI off', 'inbox001-off-${RID_OFF}', '+85230000001', '${PNID_OFF}', '+99900000099', '{"mode": "off"}'),
            ('${RID_ON}', 'INBOX-001 W2b AI on', 'inbox001-on-${RID_ON}', '+85230000002', '${PNID_ON}', '+99900000099', '{"mode": "auto"}')`)
    // W2d (migration 113): all three restaurants have the inbox switched on; OFF/ON above is the AI agent mode.
    psql(`INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${RID}'), ('${RID_OFF}'), ('${RID_ON}')`)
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
    for (const rid of [RID, RID_OFF, RID_ON]) {
      psql(`DELETE FROM agent_silences WHERE restaurant_id = '${rid}'; DELETE FROM inbox_conversations WHERE restaurant_id = '${rid}';
            DELETE FROM consent_records WHERE restaurant_id = '${rid}'; DELETE FROM events WHERE restaurant_id = '${rid}';
            DELETE FROM conversation_windows WHERE restaurant_id = '${rid}'; DELETE FROM whatsapp_messages WHERE restaurant_id = '${rid}';
            DELETE FROM agent_messages WHERE restaurant_id = '${rid}';
            DELETE FROM members WHERE restaurant_id = '${rid}'; DELETE FROM restaurants WHERE id = '${rid}'`)
    }
  })

  describe('AC-R4 ingest', () => {
    it('one POST with 2 inbound and 1 status makes 2 rows and applies the status; the same POST twice adds nothing', async () => {
      const phone = fakePhone()
      await post(text(phone, 'warm up')) // an automated reply (the fallback menu) to receive the status
      const out = psql(`SELECT m.provider_message_id FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id
                        WHERE c.restaurant_id = '${RID}' AND c.phone_e164 = '${phone}' AND m.kind = 'out' LIMIT 1`)
      expect(out).toMatch(/^wamid\./)
      const ids = [`wamid.${randomUUID()}`, `wamid.${randomUUID()}`]
      const meta = {
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ value: {
          metadata: { phone_number_id: PNID },
          contacts: [{ wa_id: phone.slice(1), profile: { name: 'Profile Name' } }],
          messages: ids.map((id) => ({ id, from: phone.slice(1), timestamp: nowSeconds(), type: 'text', text: { body: 'hi' } })),
          statuses: [{ id: out, status: 'read', timestamp: nowSeconds(), recipient_id: phone.slice(1) }],
        } }] }],
      }
      expect((await post(meta)).status).toBe(200)
      const count = () => psql(`SELECT count(*) FROM inbox_messages WHERE restaurant_id = '${RID}' AND provider_message_id IN ('${ids[0]}', '${ids[1]}')`)
      expect(count()).toBe('2')
      expect(psql(`SELECT status FROM inbox_messages WHERE restaurant_id = '${RID}' AND provider_message_id = '${out}'`)).toBe('read')
      expect(psql(`SELECT contact_name FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'`)).toBe('Profile Name')
      await post(meta)
      expect(count()).toBe('2')
    })

    it('two parallel first messages make one conversation; a future timestamp is clamped', async () => {
      const phone = fakePhone()
      const future = String(Math.floor(Date.now() / 1000) + 86_400 * 30)
      await Promise.all([post(text(phone, 'a')), post(v2(phone, { type: 'text', text: { body: 'b' }, timestamp: future }))])
      expect(psql(`SELECT count(*) FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'`)).toBe('1')
      expect(psql(`SELECT bool_and(sent_at <= now()) FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id
                   WHERE c.restaurant_id = '${RID}' AND c.phone_e164 = '${phone}' AND m.kind = 'in'`)).toBe('t')
    })

    it('button and list replies are stored by title (encrypted); other types as [<type> message]', async () => {
      const phone = fakePhone()
      await setInboxHandover(RID, phone, 'staff_reply') // keep the bot quiet; only storage is under test
      await post(v2(phone, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'POINTS', title: 'My points' } } }))
      await post(v2(phone, { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'REWARDS', title: 'Rewards' } } }))
      await post(v2(phone, { type: 'location', location: { latitude: 22.3, longitude: 114.2 } }))
      expect(messages(phone)).toBe('in:interactive:false:-:true,in:interactive:false:-:true,in:location:false:-:true')
    })
  })

  describe('AC-R6 handover silences every bot reply', () => {
    const cases: Array<[string, (phone: string) => unknown]> = [
      ['free text', (p) => text(p, 'what time do you open?')],
      ['JOIN', (p) => text(p, 'JOIN')],
      ['CLAIM', (p) => text(p, `CLAIM_${randomUUID()}`)],
      ['a button tap', (p) => v2(p, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'POINTS', title: 'My points' } } })],
      ['a Flow reply', (p) => v2(p, { type: 'interactive', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', body: 'Sent', response_json: JSON.stringify({ flow_token: 'ft', name: 'Diner', topic: 'booking' }) } } })],
      ['a booking confirm code', (p) => text(p, '7KQ2MP')],
      ['an image', (p) => v2(p, { type: 'image', image: { id: `media-${randomUUID()}`, mime_type: 'image/jpeg' } })],
      ['a handover keyword', (p) => text(p, '真人')],
    ]

    it.each(cases)('%s → 0 port calls, stored, counted unread', async (_, build) => {
      const phone = fakePhone()
      await setInboxHandover(RID, phone, 'staff_reply')
      expect((await post(build(phone))).status).toBe(200)
      expect(sendsTo(phone)).toEqual([])
      const [, unread, handover] = conversation(phone).split('|')
      expect(unread).toBe('1')
      expect(handover).toBe('true')
      expect(messages(phone)).toMatch(/^in:/)
    })

    it('STOP writes opted_out and sends nothing', async () => {
      const phone = fakePhone()
      psql(`INSERT INTO members (restaurant_id, phone, name, status) VALUES ('${RID}', '${phone}', 'Diner', 'active');
            INSERT INTO consent_records (restaurant_id, phone_e164, category, status, source) VALUES ('${RID}', '${phone}', 'marketing', 'opted_in', 'whatsapp')`)
      await setInboxHandover(RID, phone, 'staff_reply')
      expect((await post(text(phone, 'STOP'))).status).toBe(200)
      expect(sendsTo(phone)).toEqual([])
      expect(psql(`SELECT status FROM consent_records WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'`)).toBe('opted_out')
      expect(psql(`SELECT status FROM members WHERE restaurant_id = '${RID}' AND phone = '${phone}'`)).toBe('unsubscribed')
    })

    // W2f (WAQ-015 START mirrored from STOP, spec Q1): resubscribed silently, handover kept.
    it.each(['START', '訂閱', '重新訂閱'])('%s after STOP re-opts in marketing and reactivates, sends nothing, handover stays', async (keyword) => {
      const phone = fakePhone()
      psql(`INSERT INTO members (restaurant_id, phone, name, status) VALUES ('${RID}', '${phone}', 'Diner', 'unsubscribed');
            INSERT INTO consent_records (restaurant_id, phone_e164, category, status, source, revoked_at) VALUES ('${RID}', '${phone}', 'marketing', 'opted_out', 'whatsapp', now())`)
      await setInboxHandover(RID, phone, 'staff_reply')
      expect((await post(text(phone, keyword))).status).toBe(200)
      expect(sendsTo(phone)).toEqual([])
      expect(psql(`SELECT string_agg(status, ',') FROM consent_records WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}' AND category = 'marketing' AND status <> 'opted_out'`)).toBe('opted_in')
      expect(psql(`SELECT status FROM members WHERE restaurant_id = '${RID}' AND phone = '${phone}'`)).toBe('active')
      expect(await isInboxHandoverActive(RID, phone)).toBe(true)
      expect(messages(phone)).toMatch(/^in:text:false/)
    })

    it('a keyword with no handover starts one and gets only the one acknowledgement (O4); after resolve, free text gets the normal reply', async () => {
      const phone = fakePhone()
      await post(text(phone, 'Human'))
      expect(textsTo(phone)).toEqual([ZH_ACK])
      expect(sendsTo(phone).map((x) => x.method)).toEqual(['sendText'])
      expect(await isInboxHandoverActive(RID, phone)).toBe(true)
      expect(psql(`SELECT handoff_reason FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${phone}'`)).toBe('keyword')
      const [id] = conversation(phone).split('|')
      expect(await resolveInboxConversation(RID, id, randomUUID())).toBe(true)
      await post(text(phone, 'what time do you open?'))
      expect(sendsTo(phone).length).toBeGreaterThan(0)
    })

    it('handoff_to_staff (worker wiring) and a staff send each set handover', async () => {
      const agentPhone = fakePhone()
      const deps = agentWorkerDeps(vi.fn(), () => {})
      // As the worker wires the tool in an auto run (process-agent-reply.ts callModel; shadow: W2c F1 test).
      const silences = { silenceUntil: async (key: { restaurantId: string; phone: string }, until: string) => {
        await deps.silences.silenceUntil(key, until)
        await deps.handOverToInbox(key)
      } }
      const run = createAgentToolExecutor({
        key: { restaurantId: RID, phone: agentPhone }, enabledTools: ['handoff_to_staff'], agentMode: 'auto', handoffSilenceHours: 12,
        now: () => new Date(), data: deps.toolData, silences, booking: null,
      })
      expect(await run('handoff_to_staff', {})).toMatchObject({ handedOff: true })
      await flushInboxMirror()
      expect(sendsTo(agentPhone)).toEqual([]) // W2b AC-10b-ONCE: handoff_to_staff never triggers the ack
      expect(psql(`SELECT handoff_reason FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${agentPhone}'`)).toBe('agent')
      expect(psql(`SELECT count(*) FROM agent_silences WHERE restaurant_id = '${RID}' AND phone = '${agentPhone}'`)).toBe('1')

      const staffPhone = fakePhone()
      await post(text(staffPhone, 'hello'))
      const [conversationId] = conversation(staffPhone).split('|')
      expect(await isInboxHandoverActive(RID, staffPhone)).toBe(false)
      const sendsBefore = sendsTo(staffPhone).length
      await recordInboxStaffSend({
        restaurantId: RID, conversationId, authorUserId: randomUUID(), sentAtIso: new Date().toISOString(), providerMessageId: `wamid.${randomUUID()}`,
        messageType: 'text', body: null, templateName: null, status: 'sent', statusError: null,
      })
      await flushInboxMirror()
      expect(await isInboxHandoverActive(RID, staffPhone)).toBe(true)
      expect(sendsTo(staffPhone).length).toBe(sendsBefore) // W2b AC-10b-ONCE: a staff send never triggers the ack
    })
  })

  describe('W2b AC-10b contact-us hands over when the AI is off (O4)', () => {
    it('AC-10b-OFF: typed CONTACT → handover contact_us, one zh-HK ack, no Flow/form/redirect; the ack is an automated thread message', async () => {
      const phone = fakePhone()
      expect((await post(off.text(phone, 'CONTACT'))).status).toBe(200)
      expect(handover(RID_OFF, phone)).toBe('contact_us')
      expect(sendsTo(phone).map((x) => x.method)).toEqual(['sendText'])
      expect(textsTo(phone)).toEqual([ZH_ACK])
      expect(automatedOutTexts(RID_OFF, phone)).toEqual([ZH_ACK])
    })

    it('AC-10b-OFF: tapped contact-us row from a member who prefers English → the English ack only', async () => {
      const phone = fakePhone()
      psql(`INSERT INTO members (restaurant_id, phone, name, status, preferred_language) VALUES ('${RID_OFF}', '${phone}', 'Diner', 'active', 'en')`)
      expect((await post(off.tap(phone))).status).toBe(200)
      expect(handover(RID_OFF, phone)).toBe('contact_us')
      expect(sendsTo(phone).map((x) => x.method)).toEqual(['sendText'])
      expect(textsTo(phone)).toEqual([EN_ACK])
      expect(automatedOutTexts(RID_OFF, phone)).toEqual([EN_ACK])
    })

    it('AC-10b-ON: AI on → typed CONTACT and a tap run handleContact (redirect CTA) and set no handover', async () => {
      const phone = fakePhone()
      await post(on.text(phone, 'CONTACT'))
      await post(on.tap(phone))
      expect(sendsTo(phone).map((x) => x.method)).toEqual(['sendCtaUrlButton', 'sendCtaUrlButton'])
      expect(textsTo(phone)).toEqual([])
      expect(handover(RID_ON, phone)).toBe('none')
    })

    it('AC-10b-ONCE: two concurrent taps → one transition, one ack; a later tap → zero sends', async () => {
      const phone = fakePhone()
      await Promise.all([post(off.tap(phone)), post(off.tap(phone))])
      expect(textsTo(phone)).toEqual([ZH_ACK])
      expect(sendsTo(phone).length).toBe(1)
      expect(handover(RID_OFF, phone)).toBe('contact_us')
      await post(off.tap(phone))
      await post(off.text(phone, 'CONTACT'))
      expect(sendsTo(phone).length).toBe(1)
    })

    it('AC-10b-ONCE (SQL): a second start while the first is still uncommitted waits, then reports no transition', async () => {
      const phone = fakePhone()
      const run = (sql: string) =>
        promisify(execFile)('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' })
          .then((r) => r.stdout.trim())
      const call = `SELECT start_inbox_handover('${RID_OFF}', '${phone}', 'contact_us')`
      const first = run(`BEGIN; ${call}; SELECT pg_sleep(1); COMMIT;`)
      await new Promise((r) => setTimeout(r, 300))
      const second = run(call)
      expect(await Promise.all([first, second])).toEqual(['t', 'f'])
      expect(handover(RID_OFF, phone)).toBe('contact_us')
    })

    it('AC-10b-ONCE: a tap and a keyword at once → one ack', async () => {
      const phone = fakePhone()
      await Promise.all([post(off.tap(phone)), post(off.text(phone, '真人'))])
      expect(textsTo(phone)).toEqual([ZH_ACK])
      expect(sendsTo(phone).length).toBe(1)
    })

    it('AC-10b-ONCE: a keyword at an AI-on restaurant → one ack (reason keyword); again while handed over → zero sends', async () => {
      const phone = fakePhone()
      await post(on.text(phone, 'staff'))
      expect(handover(RID_ON, phone)).toBe('keyword')
      expect(textsTo(phone)).toEqual([ZH_ACK])
      await post(on.text(phone, '人工'))
      await post(on.tap(phone))
      expect(sendsTo(phone).length).toBe(1)
    })

    it('AC-10b-FAIL: the handover write fails → today\'s handleContact runs; the error log has ids only', async () => {
      const phone = fakePhone()
      psql(`REVOKE EXECUTE ON FUNCTION start_inbox_handover(UUID, TEXT, TEXT) FROM service_role`)
      try {
        expect((await post(off.text(phone, 'CONTACT'))).status).toBe(200)
      } finally {
        psql(`GRANT EXECUTE ON FUNCTION start_inbox_handover(UUID, TEXT, TEXT) TO service_role`)
      }
      expect(sendsTo(phone).map((x) => x.method)).toEqual(['sendCtaUrlButton'])
      expect(textsTo(phone)).toEqual([])
      expect(handover(RID_OFF, phone)).toBe('none')
      const failure = logged.filter((l) => (l as { event: string }).event === 'inbox.handover_set_failed')
      expect(failure).toEqual([{ level: 'error', event: 'inbox.handover_set_failed', data: { restaurantId: RID_OFF, reason: 'contact_us', error: 'inbox.handover_start failed: 42501' } }])
      expect(JSON.stringify(logged)).not.toContain(phone.slice(1))
    })
  })

  describe('AC-R3 no key', () => {
    it('key unset → 200, the row has a null body, the bot reply still goes out', async () => {
      vi.stubEnv('INBOX_ENCRYPTION_KEY', '')
      resetInboxCipherWarning()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const phone = fakePhone()
      expect((await post(text(phone, SENTINEL))).status).toBe(200)
      expect(sendsTo(phone).length).toBeGreaterThan(0)
      expect(messages(phone, "m.kind = 'in'")).toBe('in:text:false:-:false')
      expect(psql(`SELECT count(*) FROM inbox_messages WHERE restaurant_id = '${RID}' AND body_ciphertext LIKE '%${SENTINEL}%'`)).toBe('0')
      warn.mockRestore()
    })
  })

  describe('AC-R9 automated sends are mirrored', () => {
    it('a command reply and the fallback menu appear as automated out messages', async () => {
      const phone = fakePhone()
      await post(text(phone, 'HELP'))
      await post(text(phone, 'what time do you open?'))
      expect(sendsTo(phone).length).toBeGreaterThanOrEqual(2)
      const outs = messages(phone, "m.kind = 'out'").split(',')
      expect(outs.length).toBe(sendsTo(phone).length)
      expect(outs.every((o) => /^out:(text|interactive):true:-:true$/.test(o))).toBe(true)
    })

    it('a campaign template send appears as an automated out message by template name', async () => {
      const phone = fakePhone()
      const result = await sendWhatsAppTemplateMessage({ phoneNumberId: PNID, to: phone, template: buildWhatsAppTemplate({ name: 'inbox_test_promo' }), paramValues: { customer_name: 'Diner' } })
      expect(result.ok).toBe(true)
      await flushInboxMirror()
      expect(messages(phone, "m.kind = 'out'")).toBe('out:template:true:inbox_test_promo:false')
    })
  })

  describe('AC-R10 logs carry ids only', () => {
    it('ingest, an automated send and a status log no sentinel body and no phone', async () => {
      const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m))
      const phone = fakePhone()
      await post(text(phone, SENTINEL))
      const out = psql(`SELECT m.provider_message_id FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id
                        WHERE c.restaurant_id = '${RID}' AND c.phone_e164 = '${phone}' AND m.kind = 'out' LIMIT 1`)
      // The Kapso v2 outbound status shape (fixtures/kapso-v2-delivered.json): it echoes the sent text.
      await post({
        message: { id: out, timestamp: nowSeconds(), type: 'text', to: phone.slice(1), text: { body: SENTINEL },
          kapso: { direction: 'outbound', status: 'delivered', statuses: [{ id: out, status: 'delivered', timestamp: nowSeconds(), recipient_id: phone.slice(1) }] } },
        conversation: { phone_number: phone.slice(1), phone_number_id: PNID },
        phone_number_id: PNID,
      })
      expect(psql(`SELECT status FROM inbox_messages WHERE restaurant_id = '${RID}' AND provider_message_id = '${out}'`)).toBe('delivered')
      const captured = JSON.stringify([logged, ...spies.map((s) => s.mock.calls)])
      for (const s of spies) s.mockRestore()
      const inboxLines = JSON.stringify(logged.filter((l) => String((l as { event: string }).event).startsWith('inbox.')))
      expect(captured).not.toContain(SENTINEL)
      expect(inboxLines).not.toContain(phone.slice(1))
      expect(captured).not.toContain(phone.slice(1))
    })
  })
})
