// INBOX-001 W2: the staff send rules (R7, R14, R15) and the list views/chips (AC-5).
import { describe, it, expect } from 'vitest'
import {
  consentStateFrom, providerErrorText, sendFailureCode, staffTextError, templateRefusal, templateSendable, type InboxTemplate,
} from '../staff-send-rules'
import { conversationChips, isInboxView } from '../inbox-views'
import { replyWindowUntil } from '../reply-window'

const tpl = (patch: Partial<InboxTemplate> = {}): InboxTemplate => ({
  id: 't', name: 'n', language: 'en', category: 'UTILITY', status: 'approved', bodyText: 'Hi {{name}}', needsExtraParams: false, ...patch,
})
const open = { optedOut: false, marketingOptedIn: false }

describe('staff send rules', () => {
  it('R7 text: empty/blank and over 4096 code points are refused; emoji count as one', () => {
    expect(staffTextError('')).toBe('text_empty')
    expect(staffTextError(' \n\t')).toBe('text_empty')
    expect(staffTextError('😀'.repeat(4096))).toBeNull()
    expect(staffTextError('a'.repeat(4097))).toBe('text_too_long')
  })

  it('R7/R15 template refusal order: not approved → unsupported → opted out → marketing consent → variables', () => {
    expect(templateRefusal(tpl({ status: 'pending' }), {}, { optedOut: true, marketingOptedIn: false })).toBe('template_not_approved')
    expect(templateRefusal(tpl({ needsExtraParams: true }), {}, { optedOut: true, marketingOptedIn: false })).toBe('template_unsupported')
    expect(templateRefusal(tpl(), { name: 'x' }, { optedOut: true, marketingOptedIn: true })).toBe('opted_out')
    expect(templateRefusal(tpl({ category: 'MARKETING' }), { name: 'x' }, open)).toBe('marketing_consent_required')
    expect(templateRefusal(tpl({ category: 'MARKETING' }), { name: 'x' }, { optedOut: false, marketingOptedIn: true })).toBeNull()
    expect(templateRefusal(tpl(), {}, open)).toBe('template_variables_count')
    expect(templateRefusal(tpl(), { name: 'x' }, open)).toBeNull()
    expect(templateSendable(tpl({ bodyText: null }))).toBe(false)
  })

  it('R15 consent: the latest row per category decides; any opted_out category or an unsubscribed member opts out', () => {
    const rows = [
      { category: 'marketing', status: 'opted_out', capturedAt: '2026-01-01T00:00:00Z' },
      { category: 'marketing', status: 'opted_in', capturedAt: '2026-06-01T00:00:00Z' },
    ]
    expect(consentStateFrom(rows, false)).toEqual({ optedOut: false, marketingOptedIn: true })
    expect(consentStateFrom([...rows, { category: 'transactional', status: 'opted_out', capturedAt: '2026-02-01T00:00:00Z' }], false).optedOut).toBe(true)
    expect(consentStateFrom(rows, true).optedOut).toBe(true)
    expect(consentStateFrom([], false)).toEqual({ optedOut: false, marketingOptedIn: false })
  })

  it('R14 provider errors: the Meta code is kept, 131047 is window_closed, the rest send_failed', () => {
    const text = providerErrorText({ title: 'kapso_send_error', details: '(#131047) Re-engagement message' })
    expect(text).toBe('131047 kapso_send_error')
    expect(sendFailureCode(text)).toBe('window_closed')
    expect(sendFailureCode(providerErrorText({ title: 'kapso_send_error', details: '(#131026) x' }))).toBe('send_failed')
    expect(providerErrorText(undefined)).toBe('send_failed')
    expect(providerErrorText({ title: 'x'.repeat(300) })).toHaveLength(200)
  })
})

describe('views and chips', () => {
  const now = new Date('2026-12-09T12:00:00Z')
  it('the five views and nothing else', () => {
    for (const v of ['open', 'awaiting_staff', 'window_closed', 'failed', 'resolved']) expect(isInboxView(v)).toBe(true)
    expect(isInboxView('all')).toBe(false)
  })

  it('chips from the conversation row', () => {
    const base = { unreadCount: 3, lastInboundAt: '2026-12-09T11:00:00Z', handoffAt: '2026-12-09T11:00:00Z', resolvedAt: null, hasFailed: true, memberId: null }
    expect(conversationChips(base, now)).toEqual({ unread: 3, awaitingStaff: true, window: 'open', failed: true, notMember: true, resolved: false })
    expect(conversationChips({ ...base, lastInboundAt: '2026-12-08T14:00:00Z' }, now).window).toBe('closing')
    expect(conversationChips({ ...base, lastInboundAt: null }, now).window).toBe('closed')
    expect(conversationChips({ ...base, resolvedAt: '2026-12-09T11:30:00Z', memberId: 'm' }, now)).toMatchObject({ awaitingStaff: false, resolved: true, notMember: false })
  })

  it('R14 send-time window from conversation_windows: null closes it', () => {
    expect(replyWindowUntil(null, now).state).toBe('closed')
    expect(replyWindowUntil('2026-12-09T14:00:00Z', now)).toMatchObject({ state: 'closing', remainingMinutes: 120 })
    expect(replyWindowUntil('2026-12-10T11:00:00Z', now).state).toBe('open')
    expect(replyWindowUntil('2026-12-09T11:00:00Z', now).state).toBe('closed')
  })
})
