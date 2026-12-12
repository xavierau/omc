// INBOX-003 AC-R10 (handler side): routeMessage leaves a pilot photo / voice
// note to the media job and routes every non-pilot message exactly as before.
// One POST resolves ONE restaurant (resolveRestaurant reads the first change's
// phone_number_id) and routeMessage routes the first message only, so a POST
// cannot mix a pilot and a non-pilot restaurant; the guard that keeps
// non-pilot routing unchanged is `inboxOn`, tested here with a deferred-ids
// set that would otherwise match.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/supabase/repositories/restaurant-repository', () => ({
  getRestaurantPhoneNumberId: vi.fn(async () => 'pn-1'),
  getReplyConfig: vi.fn(async () => null),
}))
vi.mock('@/infrastructure/supabase/repositories/member-repository', () => ({ findMemberByPhone: vi.fn(async () => null) }))
vi.mock('../service-window', () => ({ bumpServiceWindow: vi.fn(async () => undefined) }))
vi.mock('@/application/restore-member-reachability', () => ({ restoreMemberReachability: vi.fn(async () => true) }))
vi.mock('../handover-gate', () => ({ inboundGate: vi.fn(async () => 'reply') }))
vi.mock('../handover-state-handlers', () => ({ runStateHandlersSilently: vi.fn() }))
vi.mock('../optin-prompt', () => ({ maybePromptOptin: vi.fn(async () => undefined) }))
vi.mock('../language-handler', () => ({
  maybeHandleLanguageCommand: vi.fn(async () => false),
  maybeDetectLanguageForExistingMember: vi.fn(async () => undefined),
}))
vi.mock('../booking-confirm-code-handler', () => ({ maybeHandleBookingConfirmCode: vi.fn(async () => false) }))
vi.mock('../receipt-confirmation', () => ({ handleReceiptConfirmation: vi.fn(async () => false) }))
vi.mock('../optin-confirmation', () => ({ handleOptinConfirmation: vi.fn(async () => false), handleOptinRejection: vi.fn(async () => false) }))
vi.mock('../join-and-image-handlers', () => ({ handleJoin: vi.fn(), handleReceiptImage: vi.fn(async () => undefined), handlePoints: vi.fn() }))
vi.mock('../unmatched-text-handler', () => ({ dispatchUnmatchedText: vi.fn(async () => undefined) }))
vi.mock('../opt-out-handler', () => ({
  startInboundClassification: vi.fn(() => null),
  handleKeepPromotions: vi.fn(),
}))
vi.mock('../member-handlers', () => ({ handleRedeem: vi.fn(), handleUnsubscribe: vi.fn(), handleResubscribe: vi.fn(), handleRewards: vi.fn(), handleRewardRedeem: vi.fn() }))
vi.mock('../claim-handler', () => ({ handleClaim: vi.fn() }))
vi.mock('../unknown-help-handlers', () => ({ handleHelp: vi.fn(), handleUnknown: vi.fn() }))
vi.mock('../contact-handler', () => ({ handleContact: vi.fn() }))
vi.mock('../contact-us-handler', () => ({ handleContactUs: vi.fn() }))
vi.mock('../contact-form-handler', () => ({ handleContactFormSubmission: vi.fn() }))
vi.mock('../book-handler', () => ({ handleBookCommand: vi.fn() }))
vi.mock('../my-card-handler', () => ({ handleMyCard: vi.fn() }))

import { routeMessage } from '../handlers'
import { handleReceiptImage } from '../join-and-image-handlers'
import { dispatchUnmatchedText } from '../unmatched-text-handler'
import { startInboundClassification } from '../opt-out-handler'
import { unmatchedTextMediaRouting } from '../media-routing'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'

const R = 'rest-1'
const image: KapsoMessage = { messageId: 'wamid.img', from: '99912345678', type: 'image', imageId: 'kapso-img', timestamp: '1765267200' }
const audio: KapsoMessage = { messageId: 'wamid.aud', from: '99912345678', type: 'unknown', timestamp: '1765267200' }
const deferredBoth = new Set(['wamid.img', 'wamid.aud'])

beforeEach(() => vi.clearAllMocks())

describe('routeMessage: non-pilot media unchanged (R10)', () => {
  it('a non-pilot image → handleReceiptImage exactly as before, even with a matching deferred id', async () => {
    await routeMessage(image, R, vi.fn(), { inboxOn: false, mediaDeferred: deferredBoth })
    expect(handleReceiptImage).toHaveBeenCalledTimes(1)
    expect(handleReceiptImage).toHaveBeenCalledWith('pn-1', '+99912345678', R, undefined, 'kapso-img')
  })

  it('a non-pilot voice note → the unmatched routing as before (parser type unknown, no text), no job', async () => {
    await routeMessage(audio, R, vi.fn(), { inboxOn: false, mediaDeferred: deferredBoth })
    expect(dispatchUnmatchedText).toHaveBeenCalledTimes(1)
    expect(vi.mocked(dispatchUnmatchedText).mock.calls[0][0].message).toBe(audio)
    expect(handleReceiptImage).not.toHaveBeenCalled()
  })
})

describe('routeMessage: pilot media left to the job (AC-6, D4)', () => {
  it.each([['image', image], ['voice note', audio]] as const)('a pilot %s → no receipt path, no dispatch in the webhook', async (_, message) => {
    const log = vi.fn()
    await routeMessage(message, R, log, { inboxOn: true, mediaDeferred: deferredBoth })
    expect(handleReceiptImage).not.toHaveBeenCalled()
    expect(dispatchUnmatchedText).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('info', 'handler.media_deferred', { messageId: message.messageId, type: message.type })
  })

  it('a pilot message the inbox did not defer (text) is routed as today', async () => {
    const text: KapsoMessage = { messageId: 'wamid.txt', from: '99912345678', type: 'text', text: '今晚有冇位', timestamp: '1765267200' }
    await routeMessage(text, R, vi.fn(), { inboxOn: true, mediaDeferred: deferredBoth })
    expect(dispatchUnmatchedText).toHaveBeenCalledTimes(1)
  })
})

// INBOX-003 W1a-fix1 F1: a pilot photo / voice note whose job could NOT be
// handed off (not in mediaDeferred) is routed by the webhook: a photo as the
// unmatched chain on its caption or stand-in (never the receipt path, AC-6),
// a voice note exactly as today.
describe('routeMessage: pilot media with no job falls back to the webhook routing (F1)', () => {
  it('a pilot photo with no job → the unmatched chain on its caption, never handleReceiptImage', async () => {
    const captions = new Map([['wamid.img', { kind: 'image' as const, caption: '呢個幾錢?' }]])
    await routeMessage(image, R, vi.fn(), { inboxOn: true, mediaDeferred: new Set(), mediaFallback: captions })
    expect(handleReceiptImage).not.toHaveBeenCalled()
    expect(dispatchUnmatchedText).toHaveBeenCalledTimes(1)
    const ctx = vi.mocked(dispatchUnmatchedText).mock.calls[0][0]
    expect(ctx.message).toMatchObject({ messageId: 'wamid.img', from: '99912345678', type: 'text', text: '呢個幾錢?' })
    expect(ctx).toMatchObject({ restaurantId: R, phone: '+99912345678', phoneNumberId: 'pn-1' })
  })

  it('a pilot photo with no job and no caption → the stand-in [photo]', async () => {
    await routeMessage(image, R, vi.fn(), { inboxOn: true })
    expect(handleReceiptImage).not.toHaveBeenCalled()
    expect(vi.mocked(dispatchUnmatchedText).mock.calls[0][0].message).toMatchObject({ type: 'text', text: '[photo]' })
  })

  it('a pilot voice note with no job → the unmatched routing as today', async () => {
    await routeMessage(audio, R, vi.fn(), { inboxOn: true, mediaDeferred: new Set() })
    expect(dispatchUnmatchedText).toHaveBeenCalledTimes(1)
    expect(vi.mocked(dispatchUnmatchedText).mock.calls[0][0].message).toBe(audio)
  })
})

describe("W1a's MediaRouting: today's unmatched chain on the caption / stand-in", () => {
  const input = { restaurantId: R, messageId: 'wamid.img', phone: '+99912345678', phoneNumberId: 'pn-1', media: null }

  it.each([
    ['image', null, '[photo]'],
    ['audio', null, '[voice message]'],
    ['image', '呢個幾錢?', '呢個幾錢?'],
  ] as const)('%s with caption %s → a text message "%s" through dispatchUnmatchedText', async (kind, caption, text) => {
    const routing = unmatchedTextMediaRouting({ mediaAi: false, handover: { isHandoverActive: vi.fn(async () => false) }, log: vi.fn() })
    await routing.route({ ...input, kind, caption })
    expect(startInboundClassification).toHaveBeenCalledTimes(1)
    const ctx = vi.mocked(dispatchUnmatchedText).mock.calls[0][0]
    expect(ctx.message).toMatchObject({ messageId: 'wamid.img', from: '99912345678', type: 'text', text })
    expect(ctx).toMatchObject({ restaurantId: R, phone: '+99912345678', phoneNumberId: 'pn-1' })
  })

  it('handed over to staff when the job runs → silent (lazy-path parity with the webhook gate)', async () => {
    const routing = unmatchedTextMediaRouting({ mediaAi: false, handover: { isHandoverActive: vi.fn(async () => true) }, log: vi.fn() })
    await routing.route({ ...input, kind: 'image', caption: null })
    expect(dispatchUnmatchedText).not.toHaveBeenCalled()
  })

  it('media bytes are ignored in W1a (no model call path here)', async () => {
    const routing = unmatchedTextMediaRouting({ mediaAi: true, handover: { isHandoverActive: vi.fn(async () => false) }, log: vi.fn() })
    await routing.route({ ...input, kind: 'image', caption: null, media: { mime: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) } })
    expect(JSON.stringify(vi.mocked(dispatchUnmatchedText).mock.calls[0][0].message)).not.toContain('image/jpeg')
  })
})
