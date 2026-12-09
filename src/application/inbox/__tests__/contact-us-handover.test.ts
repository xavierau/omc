/**
 * INBOX-001 W2b (O4, AC-10b): contact-us hands over when the AI is off, and a
 * handover the diner starts sends exactly one acknowledgement.
 */
import { describe, it, expect, vi } from 'vitest'
import { contactUsAction } from '@/domain/inbox/handover'
import type { InboxHandoverStore } from '@/domain/ports/inbox'
import { handOverOnContactUs } from '../contact-us-handover'
import { startDinerHandover } from '../start-diner-handover'
import { gateInboundReply } from '../handover-gate'

const R = '11111111-1111-4111-8111-111111111111'
const PHONE = '+85291234567'

function store(started: boolean | Error, active = false): InboxHandoverStore {
  return {
    isHandoverActive: vi.fn(async () => active),
    setHandover: vi.fn(async () => undefined),
    startHandover: vi.fn(async () => {
      if (started instanceof Error) throw started
      return started
    }),
  }
}

function deps(started: boolean | Error, mode: 'off' | 'shadow' | 'auto' | null | Error = 'off') {
  return {
    store: store(started),
    acknowledge: vi.fn(async () => true),
    log: vi.fn(),
    readAgentMode: vi.fn(async () => {
      if (mode instanceof Error) throw mode
      return mode
    }),
  }
}

describe('contactUsAction (O4)', () => {
  it("hands over only when the agent mode is 'off'; shadow, auto and unreadable keep contact-us", () => {
    expect(contactUsAction('off')).toBe('handover')
    expect(contactUsAction('shadow')).toBe('contact_flow')
    expect(contactUsAction('auto')).toBe('contact_flow')
    expect(contactUsAction(null)).toBe('contact_flow')
  })
})

describe('startDinerHandover (O4: one ack per transition)', () => {
  it('the call that starts the handover sends one ack', async () => {
    const d = deps(true)
    expect(await startDinerHandover({ restaurantId: R, phoneE164: PHONE, reason: 'contact_us' }, d)).toBe('started')
    expect(d.store.startHandover).toHaveBeenCalledWith(R, PHONE, 'contact_us')
    expect(d.acknowledge).toHaveBeenCalledTimes(1)
  })

  it('already handed over → no ack', async () => {
    const d = deps(false)
    expect(await startDinerHandover({ restaurantId: R, phoneE164: PHONE, reason: 'keyword' }, d)).toBe('already')
    expect(d.acknowledge).not.toHaveBeenCalled()
  })

  it('a write error → failed, no ack, ids-only log', async () => {
    const d = deps(new Error('inbox.handover_start failed: 08006'))
    expect(await startDinerHandover({ restaurantId: R, phoneE164: PHONE, reason: 'contact_us' }, d)).toBe('failed')
    expect(d.acknowledge).not.toHaveBeenCalled()
    expect(d.log).toHaveBeenCalledWith('error', 'inbox.handover_set_failed', { restaurantId: R, reason: 'contact_us', error: 'inbox.handover_start failed: 08006' })
    expect(JSON.stringify(d.log.mock.calls)).not.toContain('91234567')
  })

  it('an ack that does not go out is logged; the handover stands', async () => {
    const d = deps(true)
    d.acknowledge.mockResolvedValueOnce(false)
    expect(await startDinerHandover({ restaurantId: R, phoneE164: PHONE, reason: 'keyword' }, d)).toBe('started')
    expect(d.log).toHaveBeenCalledWith('error', 'inbox.handover_ack_failed', { restaurantId: R, reason: 'keyword' })
  })

  it('an ack that throws is logged, never thrown', async () => {
    const d = deps(true)
    d.acknowledge.mockRejectedValueOnce(new Error('boom'))
    expect(await startDinerHandover({ restaurantId: R, phoneE164: PHONE, reason: 'keyword' }, d)).toBe('started')
    expect(d.log).toHaveBeenCalledWith('error', 'inbox.handover_ack_failed', { restaurantId: R, reason: 'keyword' })
  })
})

describe('handOverOnContactUs (AC-10b)', () => {
  const input = { restaurantId: R, phoneE164: PHONE }

  it('AC-10b-OFF: AI off → handover reason contact_us and one ack', async () => {
    const d = deps(true, 'off')
    expect(await handOverOnContactUs(input, d)).toBe('handed_over')
    expect(d.store.startHandover).toHaveBeenCalledWith(R, PHONE, 'contact_us')
    expect(d.acknowledge).toHaveBeenCalledTimes(1)
  })

  it('AC-10b-ONCE: AI off and already handed over → nothing sent', async () => {
    const d = deps(false, 'off')
    expect(await handOverOnContactUs(input, d)).toBe('already_handed_over')
    expect(d.acknowledge).not.toHaveBeenCalled()
  })

  it.each(['shadow', 'auto'] as const)('AC-10b-ON: AI %s → contact flow, no handover write', async (mode) => {
    const d = deps(true, mode)
    expect(await handOverOnContactUs(input, d)).toBe('contact_flow')
    expect(d.store.startHandover).not.toHaveBeenCalled()
    expect(d.acknowledge).not.toHaveBeenCalled()
  })

  it('an unreadable agent setting → contact flow (today), logged', async () => {
    for (const mode of [null, new Error('read failed')] as const) {
      const d = deps(true, mode)
      expect(await handOverOnContactUs(input, d)).toBe('contact_flow')
      expect(d.store.startHandover).not.toHaveBeenCalled()
    }
  })

  it('AC-10b-FAIL: a handover write error → contact flow, error logged with ids only', async () => {
    const d = deps(new Error('inbox.handover_start failed: 08006'), 'off')
    expect(await handOverOnContactUs(input, d)).toBe('contact_flow')
    expect(d.acknowledge).not.toHaveBeenCalled()
    expect(d.log).toHaveBeenCalledWith('error', 'inbox.handover_set_failed', { restaurantId: R, reason: 'contact_us', error: 'inbox.handover_start failed: 08006' })
    expect(JSON.stringify(d.log.mock.calls)).not.toContain('91234567')
  })
})

describe('gateInboundReply keyword (AC-10b: one ack)', () => {
  const input = { restaurantId: R, phoneE164: PHONE, text: 'Human', isStop: false }

  it('a keyword on a conversation not handed over starts it (reason keyword) and sends one ack', async () => {
    const d = { store: store(true), acknowledge: vi.fn(async () => true), log: vi.fn() }
    expect(await gateInboundReply(input, d)).toBe('start_handover')
    expect(d.store.startHandover).toHaveBeenCalledWith(R, PHONE, 'keyword')
    expect(d.acknowledge).toHaveBeenCalledTimes(1)
  })

  it('a keyword while handed over → no ack', async () => {
    const d = { store: store(false, true), acknowledge: vi.fn(async () => true), log: vi.fn() }
    expect(await gateInboundReply(input, d)).toBe('start_handover')
    expect(d.acknowledge).not.toHaveBeenCalled()
  })

  it('a keyword whose write fails → logged, still no bot reply, no ack', async () => {
    const d = { store: store(new Error('inbox.handover_start failed: 08006')), acknowledge: vi.fn(async () => true), log: vi.fn() }
    expect(await gateInboundReply(input, d)).toBe('start_handover')
    expect(d.acknowledge).not.toHaveBeenCalled()
    expect(d.log).toHaveBeenCalledWith('error', 'inbox.handover_set_failed', expect.objectContaining({ restaurantId: R }))
  })

  it('non-keyword text never acknowledges', async () => {
    const d = { store: store(true), acknowledge: vi.fn(async () => true), log: vi.fn() }
    expect(await gateInboundReply({ ...input, text: 'hello' }, d)).toBe('reply')
    expect(d.store.startHandover).not.toHaveBeenCalled()
    expect(d.acknowledge).not.toHaveBeenCalled()
  })
})
