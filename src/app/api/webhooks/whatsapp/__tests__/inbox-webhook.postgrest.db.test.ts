/**
 * INBOX-001 DB INTEGRATION through the real webhook POST handler, supabase-js,
 * PostgREST and Postgres on a LOCAL Supabase, with the WhatsApp provider faked
 * under the real inbox decorator (R16): AC-R3 (key unset), AC-R4 ingest,
 * AC-R6 handover silence (red first), AC-R9 automated mirroring, AC-R10 logs.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/app/api/webhooks/whatsapp/__tests__/inbox-webhook.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. The key is generated per run.
 * Fake data only; cleanup deletes only the restaurants this run created.
 */
import { execFileSync } from 'node:child_process'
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
function v2(phone: string, message: Record<string, unknown>, id = `wamid.${randomUUID()}`) {
  return {
    message: { id, from: phone.slice(1), timestamp: nowSeconds(), kapso: { direction: 'inbound' }, ...message },
    conversation: { contact_name: 'Diner Test', phone_number_id: PNID },
    phone_number_id: PNID,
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

d('INBOX-001 through the webhook on a real Supabase', { timeout: 60_000 }, () => {
  beforeAll(() => {
    psql(`NOTIFY pgrst, 'reload schema'`)
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id) VALUES ('${RID}', 'INBOX-001 webhook', 'inbox001-wh-${RID}', '+85230000000', '${PNID}')`)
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
    psql(`DELETE FROM agent_silences WHERE restaurant_id = '${RID}'; DELETE FROM inbox_conversations WHERE restaurant_id = '${RID}';
          DELETE FROM consent_records WHERE restaurant_id = '${RID}'; DELETE FROM events WHERE restaurant_id = '${RID}';
          DELETE FROM conversation_windows WHERE restaurant_id = '${RID}'; DELETE FROM whatsapp_messages WHERE restaurant_id = '${RID}';
          DELETE FROM members WHERE restaurant_id = '${RID}'; DELETE FROM restaurants WHERE id = '${RID}'`)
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

    it('a keyword with no handover starts one and gets no reply; after resolve, free text gets the normal reply', async () => {
      const phone = fakePhone()
      await post(text(phone, 'Human'))
      expect(sendsTo(phone)).toEqual([])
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
      const run = createAgentToolExecutor({
        key: { restaurantId: RID, phone: agentPhone }, enabledTools: ['handoff_to_staff'], agentMode: 'auto', handoffSilenceHours: 12,
        now: () => new Date(), data: deps.toolData, silences: deps.silences, booking: null,
      })
      expect(await run('handoff_to_staff', {})).toMatchObject({ handedOff: true })
      expect(psql(`SELECT handoff_reason FROM inbox_conversations WHERE restaurant_id = '${RID}' AND phone_e164 = '${agentPhone}'`)).toBe('agent')
      expect(psql(`SELECT count(*) FROM agent_silences WHERE restaurant_id = '${RID}' AND phone = '${agentPhone}'`)).toBe('1')

      const staffPhone = fakePhone()
      await post(text(staffPhone, 'hello'))
      const [conversationId] = conversation(staffPhone).split('|')
      expect(await isInboxHandoverActive(RID, staffPhone)).toBe(false)
      await recordInboxStaffSend({
        restaurantId: RID, conversationId, authorUserId: randomUUID(), sentAtIso: new Date().toISOString(), providerMessageId: `wamid.${randomUUID()}`,
        messageType: 'text', body: null, templateName: null, status: 'sent', statusError: null,
      })
      expect(await isInboxHandoverActive(RID, staffPhone)).toBe(true)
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
