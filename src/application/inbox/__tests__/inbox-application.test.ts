import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import type { InboxStatusEvent } from '@/domain/inbox/extract-inbox-events'
import type { InboundRecordInput, InboxHandoverStore, InboxStatusTarget } from '@/domain/ports/inbox'
import { ingestInboxWebhook, type IngestInboxDeps } from '../ingest-inbox-webhook'
import { inboxCipherFrom, resetInboxCipherWarning } from '../inbox-cipher'
import { applyInboxStatuses } from '../apply-inbox-statuses'
import { gateInboundReply } from '../handover-gate'
import { recordAutomatedSend } from '../record-automated-send'
import { agentInboxHandover } from '../agent-handover'
import { pruneInbox } from '../prune-inbox'
import { loadInboxKeyring } from '@/infrastructure/config/inbox-encryption-config'

// INBOX-001 unit coverage of the application layer (fakes only; the DB suites prove the SQL).
const R = 'rest-a'
const NOW = new Date('2026-12-09T08:00:00.000Z')
const SENTINEL = 'SENTINEL-allergy-peanut'

function post(...texts: string[]) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: '85291234567', profile: { name: 'Ada' } }],
      messages: texts.map((t, i) => ({ id: `wamid.${i}`, from: '85291234567', timestamp: '1765267200', type: 'text', text: { body: t } })),
      statuses: [{ id: 'wamid.out', status: 'read' }],
    } }] }],
  }
}

function deps(overrides: Partial<IngestInboxDeps> = {}): IngestInboxDeps & { rows: InboundRecordInput[] } {
  const rows: InboundRecordInput[] = []
  return {
    rows,
    cipher: () => inboxCipherFrom(InboxKeyring.fromKeys(randomBytes(32))),
    recordInbound: vi.fn(async (input: InboundRecordInput) => {
      rows.push(input)
      return { conversationId: 'c1', messageId: `m${rows.length}`, duplicate: false, handoverActive: false }
    }),
    applyStatuses: vi.fn(async () => 1),
    now: () => NOW,
    ...overrides,
  }
}

beforeEach(() => resetInboxCipherWarning())

describe('ingestInboxWebhook (R3, R4, R10)', () => {
  it('stores every message sealed, with E.164 phone, name and clamped time, and applies statuses', async () => {
    const d = deps()
    const result = await ingestInboxWebhook(post(SENTINEL, 'two'), R, vi.fn(), d)
    expect(result).toEqual({ stored: 2, duplicates: 0, statusesApplied: 1, mediaMessageIds: [], mediaFallback: new Map() })
    expect(d.rows[0]).toMatchObject({ restaurantId: R, phoneE164: '+85291234567', contactName: 'Ada', providerMessageId: 'wamid.0', messageType: 'text', sentAtIso: '2025-12-09T08:00:00.000Z' })
    expect(JSON.stringify(d.rows)).not.toContain(SENTINEL)
  })

  it('no key → rows with a null body and one warning, never plaintext', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const d = deps({ cipher: () => inboxCipherFrom(null) })
    await ingestInboxWebhook(post(SENTINEL, 'two'), R, vi.fn(), d)
    expect(d.rows.map((r) => r.body)).toEqual([null, null])
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('one failing message is logged by id only and the rest still land; it never throws', async () => {
    const log = vi.fn()
    const recordInbound = vi.fn()
      .mockRejectedValueOnce(new Error(`Invalid phone number: +85291234567 ${SENTINEL}`))
      .mockResolvedValueOnce({ conversationId: 'c', messageId: 'm', duplicate: true, handoverActive: false })
    const result = await ingestInboxWebhook(post('a', 'b'), R, log, deps({ recordInbound, applyStatuses: vi.fn(async () => { throw new Error('x') }) }))
    expect(result).toEqual({ stored: 0, duplicates: 1, statusesApplied: 0, mediaMessageIds: [], mediaFallback: new Map() })
    const logged = JSON.stringify(log.mock.calls)
    expect(logged).toContain('wamid.0')
    expect(logged).not.toMatch(/SENTINEL|85291234567/)
  })

  it('skips a sender that is not an E.164 phone', async () => {
    const d = deps()
    const body = { message: { id: 'wamid.z', from: 'abc', type: 'text', text: { body: 'x' } } }
    expect(await ingestInboxWebhook(body, R, vi.fn(), d)).toEqual({ stored: 0, duplicates: 0, statusesApplied: 0, mediaMessageIds: [], mediaFallback: new Map() })
  })
})

describe('applyInboxStatuses (R5)', () => {
  const event = (status: InboxStatusEvent['status'], error: string | null = null): InboxStatusEvent => ({ providerMessageId: 'wamid.o', status, error })

  it('applies a forward move, keeps the error for failed only, and ignores a backward one', async () => {
    let current: InboxStatusTarget = { id: 'm1', status: 'sent' }
    const update = vi.fn(async (_r: string, _t: InboxStatusTarget, next: { status: InboxStatusTarget['status'] }) => { current = { id: 'm1', status: next.status }; return true })
    const d = { find: vi.fn(async () => current), update, park: vi.fn(async () => 'parked' as const) }
    expect(await applyInboxStatuses(R, [event('read', 'ignored'), event('delivered')], d)).toBe(1)
    expect(update).toHaveBeenCalledWith(R, { id: 'm1', status: 'sent' }, { status: 'read', error: null })
    expect(await applyInboxStatuses(R, [event('failed', '131047 Re-engagement message')], d)).toBe(1)
    expect(update).toHaveBeenLastCalledWith(R, { id: 'm1', status: 'read' }, { status: 'failed', error: '131047 Re-engagement message' })
  })

  it('retries a lost compare-and-set at most three times', async () => {
    const update = vi.fn(async () => false)
    const park = vi.fn(async () => 'parked' as const)
    expect(await applyInboxStatuses(R, [event('read')], { find: vi.fn(async () => ({ id: 'm', status: 'sent' as const })), update, park })).toBe(0)
    expect(update).toHaveBeenCalledTimes(3)
    expect(park).not.toHaveBeenCalled()
  })

  it('W2c F4: a receipt with no outbound row yet is parked (applied by the writer later), not dropped', async () => {
    const update = vi.fn(async () => true)
    const park = vi.fn(async () => 'parked' as const)
    expect(await applyInboxStatuses(R, [event('failed', '131026 Message undeliverable')], { find: vi.fn(async () => null), update, park })).toBe(0)
    expect(park).toHaveBeenCalledWith(R, { providerMessageId: 'wamid.o', status: 'failed', error: '131026 Message undeliverable' })
    expect(update).not.toHaveBeenCalled()
  })

  it('W2c F4: the row appeared while parking ("exists") → read again and applied as usual', async () => {
    const find = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: 'm', status: 'sent' as const })
    const update = vi.fn(async () => true)
    const park = vi.fn(async () => 'exists' as const)
    expect(await applyInboxStatuses(R, [event('delivered')], { find, update, park })).toBe(1)
    expect(update).toHaveBeenCalledWith(R, { id: 'm', status: 'sent' }, { status: 'delivered', error: null })
  })
})

function handoverStore(active: boolean | Error): InboxHandoverStore & { set: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn> } {
  const set = vi.fn(async () => undefined)
  const start = vi.fn(async () => active !== true)
  return { set, setHandover: set, start, startHandover: start, isHandoverActive: vi.fn(async () => { if (active instanceof Error) throw active; return active }) }
}
const gateDeps = (store: InboxHandoverStore, log = vi.fn()) => ({ store, log, acknowledge: vi.fn(async () => true) })

describe('gateInboundReply (R6, O4)', () => {
  const input = { restaurantId: R, phoneE164: '+85291234567', text: 'hello', isStop: false }

  it('handover → silent; STOP → record only; none → reply', async () => {
    expect(await gateInboundReply(input, gateDeps(handoverStore(true)))).toBe('silent')
    expect(await gateInboundReply({ ...input, text: 'STOP', isStop: true }, gateDeps(handoverStore(true)))).toBe('record_stop_only')
    expect(await gateInboundReply(input, gateDeps(handoverStore(false)))).toBe('reply')
  })

  it('a keyword starts handover (reason keyword) and gets no bot reply (its one ack: contact-us-handover.test.ts)', async () => {
    const store = handoverStore(false)
    expect(await gateInboundReply({ ...input, text: 'Human' }, gateDeps(store))).toBe('start_handover')
    expect(store.start).toHaveBeenCalledWith(R, '+85291234567', 'keyword')
  })

  it('a failed lookup logs ids only and lets the bot reply (O4)', async () => {
    const log = vi.fn()
    expect(await gateInboundReply(input, gateDeps(handoverStore(new Error('inbox.handover_read failed: 08006')), log))).toBe('reply')
    expect(log).toHaveBeenCalledWith('error', 'inbox.handover_lookup_failed', { restaurantId: R, error: 'inbox.handover_read failed: 08006' })
  })
})

describe('recordAutomatedSend (R9)', () => {
  const content = { messageType: 'text' as const, text: SENTINEL, templateName: null }
  const ok = { ok: true, kapsoMessageId: 'wamid.s', raw: {} }

  it('records a successful send for the restaurant that owns the number, sealed', async () => {
    const record = vi.fn(async () => 'm1')
    const d = { cipher: () => inboxCipherFrom(InboxKeyring.fromKeys(randomBytes(32))), restaurantFor: vi.fn(async () => R), inboxEnabled: async () => true, record, now: () => NOW }
    expect(await recordAutomatedSend({ phoneNumberId: 'pn', to: '85291234567', content, result: ok }, d)).toBe(true)
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ restaurantId: R, phoneE164: '+85291234567', providerMessageId: 'wamid.s', messageType: 'text', templateName: null }))
    expect(JSON.stringify(record.mock.calls)).not.toContain(SENTINEL)
  })

  it('records nothing without a wamid, a phone or a restaurant', async () => {
    const record = vi.fn()
    const d = { cipher: () => inboxCipherFrom(null), restaurantFor: vi.fn(async () => null), inboxEnabled: async () => true, record, now: () => NOW }
    expect(await recordAutomatedSend({ phoneNumberId: 'pn', to: '85291234567', content, result: { ...ok, ok: false, kapsoMessageId: null } }, d)).toBe(false)
    expect(await recordAutomatedSend({ phoneNumberId: 'pn', to: 'x', content, result: ok }, d)).toBe(false)
    expect(await recordAutomatedSend({ phoneNumberId: 'pn', to: '85291234567', content, result: ok }, d)).toBe(false)
    expect(record).not.toHaveBeenCalled()
  })

  it('W2d AC-OFF records nothing for a restaurant whose inbox is switched off', async () => {
    const record = vi.fn()
    const inboxEnabled = vi.fn(async () => false)
    const d = { cipher: () => inboxCipherFrom(null), restaurantFor: vi.fn(async () => R), inboxEnabled, record, now: () => NOW }
    expect(await recordAutomatedSend({ phoneNumberId: 'pn', to: '85291234567', content, result: ok }, d)).toBe(false)
    expect(inboxEnabled).toHaveBeenCalledWith(R)
    expect(record).not.toHaveBeenCalled()
  })
})

describe('agentInboxHandover (F1)', () => {
  const key = { restaurantId: R, phone: '+85291234567' }

  it('sets inbox handover (reason agent)', async () => {
    const store = handoverStore(false)
    await agentInboxHandover(store, vi.fn(), async () => true)(key)
    expect(store.set).toHaveBeenCalledWith(R, '+85291234567', 'agent')
  })

  it('W2d AC-OFF the inbox switched off → no inbox write (the agent silence row is the only one)', async () => {
    const store = handoverStore(false)
    const enabled = vi.fn(async () => false)
    await agentInboxHandover(store, vi.fn(), enabled)(key)
    expect(enabled).toHaveBeenCalledWith(R, expect.any(Function))
    expect(store.set).not.toHaveBeenCalled()
  })

  it('an inbox failure is logged (ids only) and never fails the tool', async () => {
    const store = handoverStore(false)
    store.setHandover = vi.fn(async () => { throw new Error('inbox.handover_set failed: 08006') })
    const log = vi.fn()
    await expect(agentInboxHandover(store, log, async () => true)(key)).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledWith('error', 'inbox.handover_set_failed', { restaurantId: R, error: 'inbox.handover_set failed: 08006' })
  })
})

describe('pruneInbox + key config', () => {
  it('passes the policy periods (90 days, 12 months)', async () => {
    const run = vi.fn(async () => ({ bodiesPurged: 0, conversationsDeleted: 0, waMessagesPurged: 0, mediaPurged: 0 }))
    await pruneInbox(run)
    expect(run).toHaveBeenCalledWith(90, 12)
  })

  it('loads a 32-byte base64 key plus valid previous keys; missing or invalid → null', () => {
    const key = randomBytes(32).toString('base64')
    const prev = randomBytes(32).toString('base64')
    expect(loadInboxKeyring({ INBOX_ENCRYPTION_KEY: key, INBOX_ENCRYPTION_PREVIOUS_KEYS: `${prev}, nonsense` })).not.toBeNull()
    expect(loadInboxKeyring({})).toBeNull()
    expect(loadInboxKeyring({ INBOX_ENCRYPTION_KEY: randomBytes(16).toString('base64') })).toBeNull()
    expect(loadInboxKeyring({ INBOX_ENCRYPTION_KEY: 'not base64!' })).toBeNull()
  })
})
