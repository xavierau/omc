/**
 * INBOX-001 W2b (O4, AC-10b): the CONTACT route's adapter. AI off → handover
 * + one acknowledgement in the diner's language, no Flow/web form/redirect;
 * AI on → today's handleContact; a handover write error → handleContact.
 * The real-stack proof is inbox-webhook.postgrest.db.test.ts (AC-10b).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/whatsapp/messaging')
vi.mock('@/infrastructure/supabase/repositories/member-repository')
vi.mock('@/infrastructure/supabase/repositories/restaurant-repository')
vi.mock('@/infrastructure/supabase/repositories/restaurant-onboarding-repository')
vi.mock('@/infrastructure/supabase/repositories/agent-config-repository', () => ({ readAgentConfig: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/inbox-conversation-repository', () => ({
  inboxHandoverStore: { isHandoverActive: vi.fn(), setHandover: vi.fn(), startHandover: vi.fn() },
}))
vi.mock('../contact-handler', () => ({ handleContact: vi.fn(async () => ({ ok: true })) }))

import { sendTextMessage } from '@/infrastructure/whatsapp/messaging'
import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import { getRestaurantDefaultLanguage } from '@/infrastructure/supabase/repositories/restaurant-onboarding-repository'
import { readAgentConfig } from '@/infrastructure/supabase/repositories/agent-config-repository'
import { inboxHandoverStore } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import { resolveAgentConfig } from '@/domain/value-objects/agent-config'
import { handleContact } from '../contact-handler'
import { handleContactUs } from '../contact-us-handler'

const R = '11111111-1111-4111-8111-111111111111'
const PNID = 'pnid-1'
const PHONE = '+85291234567'
const ZH_ACK = '已轉交我們的同事，他們會盡快在此回覆你。'
const EN_ACK = "We've passed you to our team; they'll reply here."

const aiMode = (mode: 'off' | 'shadow' | 'auto') =>
  vi.mocked(readAgentConfig).mockResolvedValue({ ok: true, config: resolveAgentConfig({ mode }) })

function run(log = vi.fn()) {
  return handleContactUs({ phoneNumberId: PNID, phone: PHONE, restaurantId: R, log })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(sendTextMessage).mockResolvedValue({ ok: true, kapsoMessageId: 'wamid.ack', raw: {} })
  vi.mocked(findMemberByPhone).mockResolvedValue(null)
  vi.mocked(getRestaurantDefaultLanguage).mockResolvedValue('zh_hk')
  vi.mocked(inboxHandoverStore.startHandover).mockResolvedValue(true)
})

describe('AC-10b-OFF: AI off', () => {
  it('hands over (contact_us) and sends exactly the zh-HK ack; no contact chain', async () => {
    aiMode('off')
    await run()
    expect(inboxHandoverStore.startHandover).toHaveBeenCalledWith(R, PHONE, 'contact_us')
    expect(vi.mocked(sendTextMessage).mock.calls).toEqual([[PNID, PHONE, ZH_ACK]])
    expect(handleContact).not.toHaveBeenCalled()
  })

  it("a member who prefers English gets the English ack", async () => {
    aiMode('off')
    vi.mocked(findMemberByPhone).mockResolvedValue({ preferredLanguage: 'en' } as never)
    await run()
    expect(vi.mocked(sendTextMessage).mock.calls).toEqual([[PNID, PHONE, EN_ACK]])
  })

  it('already handed over → zero sends', async () => {
    aiMode('off')
    vi.mocked(inboxHandoverStore.startHandover).mockResolvedValue(false)
    await run()
    expect(sendTextMessage).not.toHaveBeenCalled()
    expect(handleContact).not.toHaveBeenCalled()
  })
})

describe('AC-10b-ON: AI on', () => {
  it.each(['auto', 'shadow'] as const)('mode %s runs handleContact and writes no handover', async (mode) => {
    aiMode(mode)
    await run()
    expect(handleContact).toHaveBeenCalledWith(PNID, PHONE, R)
    expect(inboxHandoverStore.startHandover).not.toHaveBeenCalled()
    expect(sendTextMessage).not.toHaveBeenCalled()
  })

  it('an unreadable agent setting keeps today (handleContact)', async () => {
    vi.mocked(readAgentConfig).mockResolvedValue({ ok: false })
    await run()
    expect(handleContact).toHaveBeenCalledWith(PNID, PHONE, R)
    expect(inboxHandoverStore.startHandover).not.toHaveBeenCalled()
  })
})

describe('AC-10b-FAIL: handover write error', () => {
  it('runs handleContact; the error log carries ids only', async () => {
    aiMode('off')
    vi.mocked(inboxHandoverStore.startHandover).mockRejectedValue(new Error('inbox.handover_start failed: 08006'))
    const log = vi.fn()
    await run(log)
    expect(handleContact).toHaveBeenCalledWith(PNID, PHONE, R)
    expect(sendTextMessage).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('error', 'inbox.handover_set_failed', { restaurantId: R, reason: 'contact_us', error: 'inbox.handover_start failed: 08006' })
    expect(JSON.stringify(log.mock.calls)).not.toContain('91234567')
  })
})
