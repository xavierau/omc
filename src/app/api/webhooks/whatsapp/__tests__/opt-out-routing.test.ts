// WAQ-017 AC-3: the model opt-out check through routeMessage, with a fake
// classifier (one fetch-equivalent call per message) and the real WONB-007
// opt-in prompt gate (its use case mocked).
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../service-window', () => ({ bumpServiceWindow: vi.fn() }))
vi.mock('@/application/restore-member-reachability', () => ({ restoreMemberReachability: vi.fn() }))
vi.mock('@/application/prompt-marketing-optin', () => ({ promptMarketingOptin: vi.fn() }))
vi.mock('../handover-gate', () => ({ inboundGate: vi.fn(async () => 'reply') }))
vi.mock('../handover-state-handlers', () => ({ runStateHandlersSilently: vi.fn() }))
vi.mock('../language-handler', () => ({
  maybeHandleLanguageCommand: vi.fn(async () => false),
  maybeDetectLanguageForExistingMember: vi.fn(),
}))
vi.mock('../resolve-language', () => ({ resolveLanguageForMember: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/member-repository', () => ({ findMemberByPhone: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/consent-record-repository', () => ({
  findLatestConsentByCategory: vi.fn(),
}))
vi.mock('@/infrastructure/supabase/repositories/restaurant-repository', () => ({
  getRestaurantPhoneNumberId: vi.fn(async () => 'pn-a'),
  getReplyConfig: vi.fn(),
}))
vi.mock('@/infrastructure/whatsapp/messaging', () => ({
  sendCtaUrlButton: vi.fn(), sendInteractiveButtons: vi.fn(), sendTextMessage: vi.fn(),
}))
vi.mock('../member-handlers', () => ({
  handleRedeem: vi.fn(), handleUnsubscribe: vi.fn(), handleResubscribe: vi.fn(),
  handleRewards: vi.fn(), handleRewardRedeem: vi.fn(),
}))
vi.mock('../claim-handler', () => ({ handleClaim: vi.fn() }))
vi.mock('../join-and-image-handlers', () => ({
  handleJoin: vi.fn(), handleReceiptImage: vi.fn(), handlePoints: vi.fn(),
}))
vi.mock('../contact-handler', () => ({ handleContact: vi.fn() }))
vi.mock('../contact-form-handler', () => ({ handleContactFormSubmission: vi.fn() }))
vi.mock('../my-card-handler', () => ({ handleMyCard: vi.fn() }))
vi.mock('../unknown-help-handlers', () => ({ handleUnknown: vi.fn(), handleHelp: vi.fn() }))
vi.mock('../receipt-confirmation', () => ({ handleReceiptConfirmation: vi.fn(async () => false) }))
vi.mock('../optin-confirmation', () => ({
  handleOptinConfirmation: vi.fn(async () => false), handleOptinRejection: vi.fn(async () => false),
}))
vi.mock('../booking-confirm-code-handler', () => ({ maybeHandleBookingConfirmCode: vi.fn(async () => false) }))
vi.mock('../agent-handler', () => ({
  agentOwnsBookings: vi.fn(async () => false), maybeQueueAgentReply: vi.fn(async () => false),
}))
vi.mock('@/application/booking/inbound-booking-deps', () => ({ inboundBookingDeps: vi.fn() }))
vi.mock('@/infrastructure/supabase/client', () => ({ createServerSupabaseClient: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/inbound-classification-repository', () => ({
  findInboundClassificationOutcome: vi.fn(async () => null),
}))

import { routeMessage } from '../handlers'
import { promptMarketingOptin } from '@/application/prompt-marketing-optin'
import { inboundGate } from '../handover-gate'
import { resolveLanguageForMember } from '../resolve-language'
import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import { findLatestConsentByCategory } from '@/infrastructure/supabase/repositories/consent-record-repository'
import { getReplyConfig } from '@/infrastructure/supabase/repositories/restaurant-repository'
import { sendCtaUrlButton, sendInteractiveButtons, sendTextMessage } from '@/infrastructure/whatsapp/messaging'
import { handleUnsubscribe } from '../member-handlers'
import { handleUnknown } from '../unknown-help-handlers'
import { agentOwnsBookings, maybeQueueAgentReply } from '../agent-handler'
import { inboundBookingDeps } from '@/application/booking/inbound-booking-deps'
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { findInboundClassificationOutcome } from '@/infrastructure/supabase/repositories/inbound-classification-repository'
import { maybeHandleLanguageCommand } from '../language-handler'
import { maybeHandleBookingConfirmCode } from '../booking-confirm-code-handler'
import { handleReceiptConfirmation } from '../receipt-confirmation'
import { handleContactFormSubmission } from '../contact-form-handler'
import { resolveReplyConfig } from '@/domain/services/reply-config'
import { Language } from '@/domain/value-objects/language'
import { DEFAULT_BOOKING_CONFIG, type BookingConfig } from '@/domain/value-objects/booking-config'
import type { RouteBookingIntentDeps } from '@/application/booking/route-booking-intent'
import type { ClassifyResult } from '@/domain/ports/intent-classifier'
import type { ConsentRecord } from '@/domain/entities/consent-record'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { FakeChatTokens, FakeClassificationStore, FakeIntentClassifier } from '@/test-utils/fake-intent-classifier'
import { okResult } from '@/test-utils/send-result'

const R = 'rest-a'
const PHONE = '+85291234567'
const MEMBER = { id: 'member-1', preferredLanguage: null }
const ASK_ZH = '你係咪想停止接收推廣訊息？你嘅會員積分同獎賞不受影響。'

let config: BookingConfig
let classifier: FakeIntentClassifier
let classifications: FakeClassificationStore
let tokens: FakeChatTokens

function msg(partial: Partial<KapsoMessage>): KapsoMessage {
  return { messageId: 'wamid.1', from: PHONE, type: 'text', timestamp: '1700000000', ...partial } as KapsoMessage
}

const classified = (optOut: number | 'no' | null, intent: 'other' | 'booking' = 'other'): ClassifyResult => ({
  ok: true,
  label: intent,
  confidence: 0.95,
  ...(optOut === null
    ? {}
    : { optOut: optOut === 'no' ? { ok: true, label: 'no', confidence: 0.97 } : { ok: true, label: 'opt_out', confidence: optOut } }),
})

function consent(status: 'opted_in' | 'opted_out' | 'pending', grade = 'medium') {
  vi.mocked(findLatestConsentByCategory).mockResolvedValue({ snapshot: { status, consentGrade: grade } } as unknown as ConsentRecord)
}

beforeEach(() => {
  vi.clearAllMocks()
  config = { ...DEFAULT_BOOKING_CONFIG, mode: 'off' }
  classifier = new FakeIntentClassifier(classified(0.95))
  classifications = new FakeClassificationStore()
  tokens = new FakeChatTokens()
  vi.mocked(inboundBookingDeps).mockImplementation((log) => ({
    getConfig: async () => config, classifier, classifications, tokens, appUrl: 'https://app.example.com', log,
  }) satisfies RouteBookingIntentDeps)
  vi.mocked(getReplyConfig).mockResolvedValue(resolveReplyConfig({}))
  vi.mocked(findMemberByPhone).mockResolvedValue(MEMBER as never)
  consent('opted_in')
  vi.mocked(resolveLanguageForMember).mockResolvedValue(Language.ZH_HK)
  vi.mocked(promptMarketingOptin).mockResolvedValue({ promptSent: true })
  vi.mocked(agentOwnsBookings).mockResolvedValue(false)
  for (const send of [sendCtaUrlButton, sendInteractiveButtons, sendTextMessage]) vi.mocked(send).mockResolvedValue(okResult())
  // The stored outcome for a wamid, read from the same in-memory rows the session writes.
  vi.mocked(findInboundClassificationOutcome).mockImplementation(async (restaurantId, messageId) =>
    classifications.rows.find((r) => r.restaurantId === restaurantId && r.messageId === messageId)?.outcome ?? null)
})

const expectTodaysPath = () => {
  expect(handleUnsubscribe).not.toHaveBeenCalled()
  expect(sendInteractiveButtons).not.toHaveBeenCalled()
  expect(maybeQueueAgentReply).toHaveBeenCalledTimes(1)
  expect(handleUnknown).toHaveBeenCalledWith('pn-a', PHONE, R)
}

describe('Route 1: opt_out >= 0.90 → the WAQ-015 unsubscribe', () => {
  it.each([0.95, 0.9])('opt_out %s → unsubscribe + STOP reply; no menu, no agent queue, no opt-in prompt', async (c) => {
    classifier.result = classified(c)
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expect(handleUnsubscribe).toHaveBeenCalledWith('pn-a', PHONE, R)
    expect(handleUnknown).not.toHaveBeenCalled()
    expect(maybeQueueAgentReply).not.toHaveBeenCalled()
    expect(promptMarketingOptin).not.toHaveBeenCalled()
    expect(sendInteractiveButtons).not.toHaveBeenCalled()
    expect(classifier.calls).toHaveLength(1)
    expect(classifications.rows).toEqual([{
      restaurantId: R, messageId: 'wamid.1', label: 'other', confidence: 0.95, outcome: 'opt_out',
      optOutLabel: 'opt_out', optOutConfidence: c,
    }])
  })

  it('a member with weak consent (opt-in prompt eligible) still gets no prompt, one classification', async () => {
    consent('opted_in', 'weak')
    await routeMessage(msg({ text: 'unsubscribe me from all of this' }), R)
    expect(promptMarketingOptin).not.toHaveBeenCalled()
    expect(handleUnsubscribe).toHaveBeenCalledTimes(1)
    expect(classifier.calls).toHaveLength(1)
  })
})

describe('Route 2: 0.60 <= opt_out < 0.90 → confirm buttons only', () => {
  it.each([0.89, 0.6])('opt_out %s → one button message, no writes, no menu, no prompt', async (c) => {
    classifier.result = classified(c)
    await routeMessage(msg({ text: '我想取消推廣訊息' }), R)
    expect(sendInteractiveButtons).toHaveBeenCalledTimes(1)
    expect(sendInteractiveButtons).toHaveBeenCalledWith('pn-a', PHONE, ASK_ZH, [
      { id: 'STOP', title: '停止推廣訊息' },
      { id: 'KEEP_PROMOS', title: '不用，謝謝' },
    ])
    expect(handleUnsubscribe).not.toHaveBeenCalled()
    expect(createServerSupabaseClient).not.toHaveBeenCalled()
    expect(handleUnknown).not.toHaveBeenCalled()
    expect(maybeQueueAgentReply).not.toHaveBeenCalled()
    expect(promptMarketingOptin).not.toHaveBeenCalled()
    expect(classifier.calls).toHaveLength(1)
    expect(classifications.rows[0]).toMatchObject({ outcome: 'opt_out_asked', optOutLabel: 'opt_out', optOutConfidence: c })
  })

  it('English member → English copy', async () => {
    classifier.result = classified(0.7)
    vi.mocked(resolveLanguageForMember).mockResolvedValue(Language.EN)
    await routeMessage(msg({ text: 'pls stop the promos' }), R)
    expect(sendInteractiveButtons).toHaveBeenCalledWith('pn-a', PHONE,
      'Do you want to stop receiving our promotions? Your points and rewards are not affected.',
      [{ id: 'STOP', title: 'Stop promotions' }, { id: 'KEEP_PROMOS', title: 'No, thanks' }])
  })

  it("tapping 'stop' (id STOP) → the unsubscribe, no classifier call", async () => {
    await routeMessage(msg({ text: 'STOP', messageId: 'wamid.tap' }), R)
    expect(handleUnsubscribe).toHaveBeenCalledWith('pn-a', PHONE, R)
    expect(classifier.calls).toEqual([])
  })

  it.each([[Language.ZH_HK, '好的，你會繼續收到我哋嘅推廣。'], [Language.EN, "OK, you'll keep getting our promotions."]])(
    "tapping 'no' (id KEEP_PROMOS) → the keep-promotions reply, no writes (%s)",
    async (language, reply) => {
      vi.mocked(resolveLanguageForMember).mockResolvedValue(language)
      await routeMessage(msg({ text: 'KEEP_PROMOS', messageId: 'wamid.tap' }), R)
      expect(sendTextMessage).toHaveBeenCalledWith('pn-a', PHONE, reply)
      expect(handleUnsubscribe).not.toHaveBeenCalled()
      expect(createServerSupabaseClient).not.toHaveBeenCalled()
      expect(handleUnknown).not.toHaveBeenCalled()
      expect(promptMarketingOptin).not.toHaveBeenCalled()
      expect(classifier.calls).toEqual([])
      expect(classifications.rows).toEqual([])
    }
  )

  it('a webhook retry of an asked message does not ask twice', async () => {
    classifier.result = classified(0.75)
    await routeMessage(msg({ text: 'no more spam' }), R)
    await routeMessage(msg({ text: 'no more spam' }), R)
    expect(sendInteractiveButtons).toHaveBeenCalledTimes(1)
  })
})

describe("below 0.60, label 'no' or any failure → today's path exactly", () => {
  it.each<[string, ClassifyResult]>([
    ['opt_out 0.59', classified(0.59)],
    ["label 'no'", classified('no')],
    ['classifier timeout', { ok: false, reason: 'timeout' }],
    ['no opt-out answer', classified(null)],
    ['unparseable opt-out answer', { ok: true, label: 'other', confidence: 0.9, optOut: { ok: false, reason: 'parse' } }],
  ])('%s → fallback menu, agent queue checked, opt-in prompt as today', async (_, result) => {
    consent('pending', 'strong')
    classifier.result = result
    await routeMessage(msg({ text: '幾多錢一位' }), R)
    expectTodaysPath()
    expect(promptMarketingOptin).toHaveBeenCalledTimes(1)
    expect(classifier.calls).toHaveLength(1)
  })

  it('a failing consent lookup falls open without a classifier call', async () => {
    vi.mocked(findLatestConsentByCategory).mockRejectedValue(new Error('db down'))
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expectTodaysPath()
    expect(classifier.calls).toEqual([])
  })
})

describe('who is asked', () => {
  it('a non-member → today\'s path, no question, no classifier call (booking off)', async () => {
    vi.mocked(findMemberByPhone).mockResolvedValue(null)
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expectTodaysPath()
    expect(classifier.calls).toEqual([])
    expect(classifications.rows).toEqual([])
  })

  it('a member already opted out → today\'s path, no question, no classifier call', async () => {
    consent('opted_out')
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expectTodaysPath()
    expect(classifier.calls).toEqual([])
  })

  it('a non-member on a booking-on tenant → booking routing as today, one call, no question', async () => {
    config = { ...DEFAULT_BOOKING_CONFIG, mode: 'simple', aiRoutingEnabled: true }
    vi.mocked(findMemberByPhone).mockResolvedValue(null)
    classifier.result = classified(0.95, 'booking')
    await routeMessage(msg({ text: 'book 4 for friday, and no more ads' }), R)
    expect(sendCtaUrlButton).toHaveBeenCalledTimes(1)
    expect(handleUnsubscribe).not.toHaveBeenCalled()
    expect(classifier.calls).toHaveLength(1)
    expect(classifications.rows[0].outcome).toBe('booking_reply')
  })

  it('handover active (inbox gate state_only) → no model call at all', async () => {
    vi.mocked(inboundGate).mockResolvedValue('state_only')
    await routeMessage(msg({ text: 'remove me from your list' }), R, undefined, { inboxOn: true })
    expect(classifier.calls).toEqual([])
    expect(handleUnsubscribe).not.toHaveBeenCalled()
    expect(sendInteractiveButtons).not.toHaveBeenCalled()
  })
})

describe('with booking routing', () => {
  beforeEach(() => {
    config = { ...DEFAULT_BOOKING_CONFIG, mode: 'simple', aiRoutingEnabled: true }
  })

  it('intent booking + opt_out 0.95 → opt-out reply first, then Book now; one call, one row', async () => {
    classifier.result = classified(0.95, 'booking')
    await routeMessage(msg({ text: 'cancel my booking on Friday and stop sending me promotions' }), R)
    expect(handleUnsubscribe).toHaveBeenCalledTimes(1)
    expect(sendCtaUrlButton).toHaveBeenCalledTimes(1)
    expect(vi.mocked(handleUnsubscribe).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(sendCtaUrlButton).mock.invocationCallOrder[0])
    expect(handleUnknown).not.toHaveBeenCalled()
    expect(classifier.calls).toHaveLength(1)
    expect(classifications.rows).toHaveLength(1)
    expect(classifications.rows[0]).toMatchObject({ label: 'booking', outcome: 'opt_out', optOutConfidence: 0.95 })
  })

  it('intent booking + opt_out 0.7 → buttons first, then Book now', async () => {
    classifier.result = classified(0.7, 'booking')
    await routeMessage(msg({ text: 'table for 2 tonight? also fewer promos pls' }), R)
    expect(vi.mocked(sendInteractiveButtons).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(sendCtaUrlButton).mock.invocationCallOrder[0])
    expect(classifier.calls).toHaveLength(1)
  })

  it('intent booking, no opt-out → Book now as today, row keeps booking_reply', async () => {
    classifier.result = classified('no', 'booking')
    await routeMessage(msg({ text: '星期六晚 4 位有冇位？' }), R)
    expect(sendCtaUrlButton).toHaveBeenCalledTimes(1)
    expect(handleUnknown).not.toHaveBeenCalled()
    expect(classifications.rows[0]).toMatchObject({ outcome: 'booking_reply', optOutLabel: 'no' })
    expect(classifier.calls).toHaveLength(1)
  })

  it('the auto agent owns bookings → no booking classifier, the opt-out check still runs once', async () => {
    vi.mocked(agentOwnsBookings).mockResolvedValue(true)
    await routeMessage(msg({ text: 'unsubscribe me please thanks' }), R)
    expect(handleUnsubscribe).toHaveBeenCalledTimes(1)
    expect(maybeQueueAgentReply).not.toHaveBeenCalled()
    expect(classifier.calls).toHaveLength(1)
  })
})

describe('booking-off tenant', () => {
  it('still gets the opt-out check and one row for the classified message', async () => {
    config = { ...DEFAULT_BOOKING_CONFIG, mode: 'off' }
    classifier.result = classified('no')
    await routeMessage(msg({ text: '唔該' }), R)
    expect(classifier.calls).toHaveLength(1)
    expect(classifications.rows).toEqual([{
      restaurantId: R, messageId: 'wamid.1', label: 'other', confidence: 0.95, outcome: 'fallback',
      optOutLabel: 'no', optOutConfidence: 0.97,
    }])
  })
})

// WAQ-017 review F1: a webhook retry of a message whose row already says
// opt_out / opt_out_asked sends nothing new (owner: no false-positive unsubscribes).
describe('webhook retry after an opt-out reply (F1)', () => {
  const expectNoMenuNoAgent = () => {
    expect(handleUnknown).not.toHaveBeenCalled()
    expect(maybeQueueAgentReply).not.toHaveBeenCalled()
  }

  it('Route 1 redelivered (member now opted out) → no menu, no agent queue, no second STOP reply', async () => {
    classifier.result = classified(0.95)
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    consent('opted_out') // the first delivery's unsubscribe landed
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expect(handleUnsubscribe).toHaveBeenCalledTimes(1)
    expectNoMenuNoAgent()
    expect(sendInteractiveButtons).not.toHaveBeenCalled()
    expect(classifier.calls).toHaveLength(1)
  })

  it('Route 1 redelivered when the auto agent owns bookings → nothing re-sent', async () => {
    config = { ...DEFAULT_BOOKING_CONFIG, mode: 'simple', aiRoutingEnabled: true }
    vi.mocked(agentOwnsBookings).mockResolvedValue(true)
    classifier.result = classified(0.95)
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    consent('opted_out')
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expect(handleUnsubscribe).toHaveBeenCalledTimes(1)
    expectNoMenuNoAgent()
  })

  it('Route 1 redelivered when its unsubscribe never landed → the unsubscribe runs again, still no menu', async () => {
    classifier.result = classified(0.95)
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expect(handleUnsubscribe).toHaveBeenCalledTimes(2)
    expectNoMenuNoAgent()
  })

  it('an opted-out member\'s new message (no earlier row) → today\'s menu', async () => {
    consent('opted_out')
    await routeMessage(msg({ text: 'remove me from your list', messageId: 'wamid.new' }), R)
    expectTodaysPath()
  })

  it('Route 2 redelivered → no second button message', async () => {
    classifier.result = classified(0.75)
    await routeMessage(msg({ text: 'fewer msgs pls' }), R)
    await routeMessage(msg({ text: 'fewer msgs pls' }), R)
    expect(sendInteractiveButtons).toHaveBeenCalledTimes(1)
    expectNoMenuNoAgent()
  })

  it('Route 2 redelivered and the model now says no → still nothing (no menu, no agent queue)', async () => {
    classifier.result = classified(0.75)
    await routeMessage(msg({ text: 'fewer msgs pls' }), R)
    classifier.result = classified('no')
    await routeMessage(msg({ text: 'fewer msgs pls' }), R)
    expect(sendInteractiveButtons).toHaveBeenCalledTimes(1)
    expectNoMenuNoAgent()
  })

  it('Route 2 redelivered and the model now says 0.95 → no unsubscribe (the earlier answer decides)', async () => {
    classifier.result = classified(0.75)
    await routeMessage(msg({ text: 'fewer msgs pls' }), R)
    classifier.result = classified(0.95)
    await routeMessage(msg({ text: 'fewer msgs pls' }), R)
    expect(handleUnsubscribe).not.toHaveBeenCalled()
    expect(sendInteractiveButtons).toHaveBeenCalledTimes(1)
  })

  describe('with booking routing', () => {
    beforeEach(() => {
      config = { ...DEFAULT_BOOKING_CONFIG, mode: 'simple', aiRoutingEnabled: true }
    })

    it('mixed opt-out + Book now redelivered → nothing re-sent', async () => {
      classifier.result = classified(0.95, 'booking')
      await routeMessage(msg({ text: 'table for 2 and stop the promos' }), R)
      consent('opted_out')
      await routeMessage(msg({ text: 'table for 2 and stop the promos' }), R)
      expect(handleUnsubscribe).toHaveBeenCalledTimes(1)
      expect(sendCtaUrlButton).toHaveBeenCalledTimes(1)
      expectNoMenuNoAgent()
    })

    it('mixed ask + Book now redelivered → no second buttons, no second Book now', async () => {
      classifier.result = classified(0.7, 'booking')
      await routeMessage(msg({ text: 'table for 2? fewer promos pls' }), R)
      await routeMessage(msg({ text: 'table for 2? fewer promos pls' }), R)
      expect(sendInteractiveButtons).toHaveBeenCalledTimes(1)
      expect(sendCtaUrlButton).toHaveBeenCalledTimes(1)
      expectNoMenuNoAgent()
    })
  })
})

// WAQ-017 review F2: the early opt-out check before the opt-in prompt only
// classifies text that will reach the unmatched-text path.
describe('opt-in prompt preempt scope (F2)', () => {
  beforeEach(() => consent('opted_in', 'weak')) // prompt-eligible: the preempt would classify

  it.each<[string, () => void, Partial<KapsoMessage>]>([
    ['language command', () => vi.mocked(maybeHandleLanguageCommand).mockResolvedValueOnce(true), { text: 'LANG EN' }],
    ['booking confirm code', () => vi.mocked(maybeHandleBookingConfirmCode).mockResolvedValueOnce(true), { text: 'Confirm my booking K7MQ3X' }],
    ['receipt amount', () => vi.mocked(handleReceiptConfirmation).mockResolvedValueOnce(true), { text: '120.5' }],
    ['contact-form submission', () => {}, { text: 'submitted', flowResponse: { name: 'A' } } as Partial<KapsoMessage>],
  ])('%s → no classifier call, opt-in prompt as today', async (_, claim, partial) => {
    claim()
    await routeMessage(msg(partial), R)
    expect(classifier.calls).toEqual([])
    expect(promptMarketingOptin).toHaveBeenCalledTimes(1)
    expect(handleUnknown).not.toHaveBeenCalled()
  })

  it('the contact-form submission reached its handler', async () => {
    await routeMessage(msg({ text: 'submitted', flowResponse: { name: 'A' } } as Partial<KapsoMessage>), R)
    expect(handleContactFormSubmission).toHaveBeenCalledTimes(1)
  })

  it('unmatched text → one classifier call shared by the preempt and the dispatcher', async () => {
    classifier.result = classified(0.95)
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expect(classifier.calls).toHaveLength(1)
    expect(promptMarketingOptin).not.toHaveBeenCalled()
  })
})

// WAQ-017 review F3: a restaurant with AI routing off gets no model call; keywords still work.
describe('AI routing off (F3)', () => {
  it.each(['off', 'simple'] as const)('booking mode %s, aiRoutingEnabled false → no classifier call, today\'s path', async (mode) => {
    config = { ...DEFAULT_BOOKING_CONFIG, mode, aiRoutingEnabled: false }
    classifier.result = classified(0.95)
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expect(classifier.calls).toEqual([])
    expectTodaysPath()
  })

  it.each(['STOP', 'unsubscribe', '取消訂閱'])('%s still unsubscribes', async (text) => {
    config = { ...DEFAULT_BOOKING_CONFIG, mode: 'off', aiRoutingEnabled: false }
    await routeMessage(msg({ text }), R)
    expect(handleUnsubscribe).toHaveBeenCalledWith('pn-a', PHONE, R)
    expect(classifier.calls).toEqual([])
  })
})

// WAQ-017 review F6: a classifier that throws or rejects falls open.
describe('classifier rejection (F6)', () => {
  it('a rejecting classifier → today\'s path, the request does not throw', async () => {
    classifier.classify = async () => { throw new Error('boom') }
    await routeMessage(msg({ text: 'remove me from your list' }), R)
    expectTodaysPath()
  })
})
