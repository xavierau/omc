/**
 * INBOX-001 DB INTEGRATION (migration 109) through supabase-js, a real PostgREST and
 * Postgres on a LOCAL Supabase: AC-R2 isolation, AC-R3 at rest, AC-R5 statuses,
 * AC-R12 prune, and the handover writes (staff send, resolve, reopen).
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/infrastructure/supabase/repositories/__tests__/inbox-store.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. The key is generated per run.
 * Fake data only; cleanup deletes only the restaurants this run created. The
 * prune runs inside a rolled-back transaction, so no other tenant's rows change.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { localSupabaseUrl } from '../../../../../scripts/eats365-crm-setup-guard'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import { ingestInboxDeps } from '@/application/inbox/inbox-deps'
import { ingestInboxWebhook } from '@/application/inbox/ingest-inbox-webhook'
import { recordInboxAutomated, recordInboxInbound, recordInboxStaffSend } from '../inbox-message-repository'
import {
  isInboxHandoverActive,
  reopenInboxConversation,
  resolveInboxConversation,
  setInboxHandover,
} from '../inbox-conversation-repository'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()
const psqlFails = (sql: string): string => {
  try {
    psql(sql)
    return ''
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err)
  }
}

const KEY = randomBytes(32)
const SENTINEL = `SENTINEL-${randomUUID()}`
// +999 is an unassigned country code: these numbers can never belong to anyone (the repo is public).
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const created: string[] = []

function restaurant(): string {
  const rid = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'INBOX-001', 'inbox001-${rid}', '+85230000000')`)
  created.push(rid)
  return rid
}

const inbound = (rid: string, phone: string, wamid = `wamid.${randomUUID()}`) =>
  recordInboxInbound({ restaurantId: rid, phoneE164: phone, contactName: 'Diner', providerMessageId: wamid, sentAtIso: new Date().toISOString(), messageType: 'text', body: null })

d('INBOX-001 store on a real Supabase', { timeout: 60_000 }, () => {
  beforeAll(() => {
    vi.stubEnv('INBOX_ENCRYPTION_KEY', KEY.toString('base64'))
    psql(`NOTIFY pgrst, 'reload schema'`)
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    for (const id of created.splice(0)) {
      psql(`DELETE FROM agent_silences WHERE restaurant_id = '${id}'; DELETE FROM inbox_conversations WHERE restaurant_id = '${id}';
            DELETE FROM restaurants WHERE id = '${id}'`)
    }
  })

  describe('AC-R2 isolation', () => {
    it('anon reads 0 rows or an error and cannot call the functions; authenticated is refused', async () => {
      const rid = restaurant()
      await inbound(rid, fakePhone())
      const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
      for (const table of ['inbox_conversations', 'inbox_messages']) {
        const { data, error } = await anon.from(table).select('id').eq('restaurant_id', rid)
        expect(error !== null || (data ?? []).length === 0).toBe(true)
      }
      const rpc = await anon.rpc('set_inbox_handover', { p_restaurant_id: rid, p_phone_e164: fakePhone(), p_reason: 'staff_reply' })
      expect(rpc.error).not.toBeNull()
      expect(psqlFails(`SET ROLE authenticated; SELECT count(*) FROM inbox_messages`)).toMatch(/permission denied/)
      expect(psqlFails(`SET ROLE authenticated; SELECT count(*) FROM inbox_conversations`)).toMatch(/permission denied/)
      expect(psqlFails(`SET ROLE authenticated; SELECT mark_inbox_read('${rid}', '${randomUUID()}', '${randomUUID()}')`)).toMatch(/permission denied/)
    })

    it('a message filed under another restaurant is rejected; a staff send to a foreign conversation records nothing', async () => {
      const a = restaurant()
      const b = restaurant()
      const { conversationId } = await inbound(a, fakePhone())
      expect(psqlFails(`INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, message_type, sent_at)
                        VALUES ('${b}', '${conversationId}', 'in', 'text', now())`)).toMatch(/foreign key/)
      const staff = await recordInboxStaffSend({
        restaurantId: b, conversationId, authorUserId: randomUUID(), sentAtIso: new Date().toISOString(), providerMessageId: `wamid.${randomUUID()}`,
        messageType: 'text', body: null, templateName: null, status: 'sent', statusError: null,
      })
      expect(staff).toBeNull()
      expect(psql(`SELECT count(*) FROM inbox_messages WHERE conversation_id = '${conversationId}'`)).toBe('1')
    })

    it('the same phone at two restaurants makes two conversations', async () => {
      const phone = fakePhone()
      const a = await inbound(restaurant(), phone)
      const b = await inbound(restaurant(), phone)
      expect(a.conversationId).not.toBe(b.conversationId)
      expect(psql(`SELECT count(*) FROM inbox_conversations WHERE phone_e164 = '${phone}' AND id IN ('${a.conversationId}', '${b.conversationId}')`)).toBe('2')
    })
  })

  describe('AC-R3 encrypted at rest', () => {
    it('a sentinel text is not in a raw select, and the stored row opens with the key', async () => {
      const rid = restaurant()
      const body = { message: { id: `wamid.${randomUUID()}`, from: fakePhone().slice(1), timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: SENTINEL }, kapso: { direction: 'inbound' } }, conversation: { contact_name: 'Diner' } }
      expect(await ingestInboxWebhook(body, rid, () => {}, ingestInboxDeps())).toMatchObject({ stored: 1 })
      const raw = psql(`SELECT row_to_json(m)::text FROM inbox_messages m WHERE restaurant_id = '${rid}'`)
      expect(raw).not.toContain(SENTINEL)
      expect(raw).not.toContain(Buffer.from(SENTINEL).toString('base64').slice(0, 24))
      const [cipher, keyId] = psql(`SELECT body_ciphertext || '|' || body_key_id FROM inbox_messages WHERE restaurant_id = '${rid}'`).split('|')
      expect(InboxKeyring.fromKeys(KEY).open({ ciphertext: cipher, keyId })).toBe(SENTINEL)
    })
  })

  describe('AC-R5 statuses, forward only', () => {
    async function outbound(rid: string) {
      const wamid = `wamid.${randomUUID()}`
      await recordInboxAutomated({ restaurantId: rid, phoneE164: fakePhone(), providerMessageId: wamid, sentAtIso: new Date().toISOString(), messageType: 'text', body: null, templateName: null })
      return wamid
    }
    const status = (rid: string, wamid: string, s: string, error: string | null = null) =>
      ingestInboxDeps().applyStatuses(rid, [{ providerMessageId: wamid, status: s as 'read', error }])
    const row = (rid: string, wamid: string) => psql(`SELECT status || '|' || coalesce(status_error, '') FROM inbox_messages WHERE restaurant_id = '${rid}' AND provider_message_id = '${wamid}'`)

    it('read then delivered stays read', async () => {
      const rid = restaurant()
      const wamid = await outbound(rid)
      expect(await status(rid, wamid, 'read')).toBe(1)
      expect(await status(rid, wamid, 'delivered')).toBe(0)
      expect(row(rid, wamid)).toBe('read|')
    })

    it('failed stores code + title, at most 200 chars (a real status payload through ingest)', async () => {
      const rid = restaurant()
      const wamid = await outbound(rid)
      const payload = { object: 'whatsapp_business_account', entry: [{ changes: [{ value: { statuses: [{ id: wamid, status: 'failed', errors: [{ code: 131047, title: 'Re-engagement message '.repeat(20) }] }] } }] }] }
      expect(await ingestInboxWebhook(payload, rid, () => {}, ingestInboxDeps())).toMatchObject({ statusesApplied: 1 })
      const [s, err] = row(rid, wamid).split('|')
      expect(s).toBe('failed')
      expect(err.startsWith('131047 Re-engagement')).toBe(true)
      expect(err.length).toBeLessThanOrEqual(200)
    })

    it('a status for another restaurant\'s message changes nothing', async () => {
      const a = restaurant()
      const wamid = await outbound(a)
      expect(await status(restaurant(), wamid, 'read')).toBe(0)
      expect(row(a, wamid)).toBe('sent|')
    })
  })

  describe('handover writes (F1, F2)', () => {
    it('a staff send sets handover; resolve clears it and the agent silence; a later inbound reopens without handover', async () => {
      const rid = restaurant()
      const phone = fakePhone()
      const { conversationId } = await inbound(rid, phone)
      expect(await isInboxHandoverActive(rid, phone)).toBe(false)
      const sent = await recordInboxStaffSend({
        restaurantId: rid, conversationId, authorUserId: randomUUID(), sentAtIso: new Date().toISOString(), providerMessageId: `wamid.${randomUUID()}`,
        messageType: 'text', body: null, templateName: null, status: 'sent', statusError: null,
      })
      expect(sent).not.toBeNull()
      expect(await isInboxHandoverActive(rid, phone)).toBe(true)
      expect(psql(`SELECT handoff_reason FROM inbox_conversations WHERE id = '${conversationId}'`)).toBe('staff_reply')

      psql(`INSERT INTO agent_silences (restaurant_id, phone, silenced_until) VALUES ('${rid}', '${phone}', now() + interval '1 day')`)
      expect(await resolveInboxConversation(restaurant(), conversationId, randomUUID())).toBe(false)
      expect(await resolveInboxConversation(rid, conversationId, randomUUID())).toBe(true)
      expect(await isInboxHandoverActive(rid, phone)).toBe(false)
      expect(psql(`SELECT count(*) FROM agent_silences WHERE restaurant_id = '${rid}'`)).toBe('0')

      await setInboxHandover(rid, phone, 'keyword') // set while resolved, then a new inbound reopens and clears it
      const again = await inbound(rid, phone)
      expect(again.conversationId).toBe(conversationId)
      expect(psql(`SELECT (resolved_at IS NULL)::text || '|' || (handoff_at IS NULL)::text FROM inbox_conversations WHERE id = '${conversationId}'`)).toBe('true|true')
      expect(await reopenInboxConversation(restaurant(), conversationId)).toBe(false) // not that restaurant's
      expect(await reopenInboxConversation(rid, conversationId)).toBe(true) // idempotent for its own
    })
  })

  describe('AC-R12 prune (backdated rows, rolled back)', () => {
    it('nulls bodies > 90 d, deletes conversations idle > 12 months, nulls whatsapp_messages text and payloads > 90 d', () => {
      const rid = restaurant()
      const old = randomUUID(), fresh = randomUUID(), oldMsg = randomUUID(), newMsg = randomUUID(), waOld = randomUUID(), waNew = randomUUID()
      const out = psql(`BEGIN;
        -- W2d: the whatsapp_messages purge covers switched-on restaurants only (migration 113).
        INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${rid}');
        INSERT INTO inbox_conversations (id, restaurant_id, phone_e164, last_message_at) VALUES
          ('${old}', '${rid}', '${fakePhone()}', now() - interval '13 months'),
          ('${fresh}', '${rid}', '${fakePhone()}', now() - interval '100 days');
        INSERT INTO inbox_messages (id, restaurant_id, conversation_id, kind, message_type, sent_at, body_ciphertext, body_key_id, created_at) VALUES
          ('${oldMsg}', '${rid}', '${fresh}', 'in', 'text', now() - interval '100 days', 'x', 'k', now() - interval '100 days'),
          ('${newMsg}', '${rid}', '${fresh}', 'in', 'text', now() - interval '10 days', 'y', 'k', now() - interval '10 days');
        INSERT INTO whatsapp_messages (id, restaurant_id, phone_e164, direction, category, message_type, content_preview, raw_send_response, raw_status_payload, status, queued_at) VALUES
          ('${waOld}', '${rid}', '${fakePhone()}', 'outbound', 'utility', 'text', 'old text', '{"a":1}', '{"b":2}', 'delivered', now() - interval '91 days'),
          ('${waNew}', '${rid}', '${fakePhone()}', 'outbound', 'utility', 'text', 'new text', '{"a":1}', '{"b":2}', 'delivered', now() - interval '5 days');
        SELECT (bodies_purged >= 1 AND conversations_deleted >= 1 AND wa_messages_purged >= 1)::text FROM run_inbox_prune(90, 12);
        SELECT string_agg(x, ',') FROM (
          SELECT 'old_conv=' || count(*) AS x FROM inbox_conversations WHERE id = '${old}'
          UNION ALL SELECT 'old_body=' || coalesce(body_ciphertext, 'null') || '/' || (body_purged_at IS NOT NULL) FROM inbox_messages WHERE id = '${oldMsg}'
          UNION ALL SELECT 'new_body=' || coalesce(body_ciphertext, 'null') FROM inbox_messages WHERE id = '${newMsg}'
          UNION ALL SELECT 'wa_old=' || coalesce(content_preview, 'null') || '/' || coalesce(raw_send_response::text, 'null') || '/' || coalesce(raw_status_payload::text, 'null') || '/' || status FROM whatsapp_messages WHERE id = '${waOld}'
          UNION ALL SELECT 'wa_new=' || coalesce(content_preview, 'null') FROM whatsapp_messages WHERE id = '${waNew}'
        ) s;
        ROLLBACK;`)
      expect(out.split('\n')).toEqual(['true', 'old_conv=0,old_body=null/true,new_body=y,wa_old=null/null/null/delivered,wa_new=new text'])
      expect(psqlFails(`SELECT * FROM run_inbox_prune(0, 12)`)).toMatch(/22023|positive/)
    })
  })
})
