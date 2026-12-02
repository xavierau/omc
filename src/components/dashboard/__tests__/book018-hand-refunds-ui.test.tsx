/**
 * BOOK-018 (spec AC-1, AC-4, UI Feedback States): the "refund by hand" notice
 * shows only with a count; each list row carries guest, phone, amount, booking
 * date and time, when they paid and the closed-card reason, and its
 * "Refunded another way"; the toasts for done / already closed / error; both
 * locales carry every new string.
 */
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${ns}.${key}:${JSON.stringify(vars)}` : `${ns}.${key}`,
  useLocale: () => 'en',
}))

import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'
import { HandRefundNotice, HandRefundRow, paidAtText } from '../bookings/hand-refunds'
import { handRefundToast } from '../bookings/use-hand-refunds'
import type { HandRefundDeposit } from '@/domain/ports/booking-deposit'

const deposit: HandRefundDeposit = {
  depositId: 'dep-1', bookingId: 'b-1', name: 'Chan Tai Man', phone: '+85291230018', amount: { amountMinor: 40000, currency: 'HKD' },
  bookingDate: '2026-12-24', bookingTime: '19:00', paidAt: '2026-12-01T10:31:00Z', reason: 'card_unavailable',
}

describe('BOOK-018 notice (AC-1, AC-4)', () => {
  it('none -> no notice', () => {
    expect(renderToStaticMarkup(<HandRefundNotice count={0} onOpen={() => {}} />)).toBe('')
  })

  it('one or more -> the notice with the count and Open', () => {
    const html = renderToStaticMarkup(<HandRefundNotice count={2} onOpen={() => {}} />)
    expect(html).toContain('data-testid="bookings-hand-refund-notice"')
    expect(html).toContain('data-count="2"')
    expect(html).toContain('bookings.handRefund.notice:{&quot;count&quot;:2}')
    expect(html).toContain('data-testid="bookings-hand-refund-open"')
  })
})

describe('BOOK-018 list row (AC-1, AC-2)', () => {
  it('guest, phone, amount, booking date and time, paid at, the reason, and Refunded another way', () => {
    const html = renderToStaticMarkup(<ul><HandRefundRow d={deposit} disabled={false} onAsk={() => {}} /></ul>)
    expect(html).toContain('data-testid="bookings-hand-refund-row-dep-1"')
    expect(html).toContain('Chan Tai Man')
    expect(html).toContain('+85291230018')
    expect(html).toContain('HK$400')
    expect(html).toContain('bookings.handRefund.booking:{&quot;when&quot;:&quot;Thu, Dec 24, 19:00&quot;}')
    expect(html).toContain(`bookings.handRefund.paidAt:{&quot;when&quot;:&quot;${paidAtText(deposit.paidAt!, 'en')}&quot;}`)
    expect(html).toContain('data-reason="card_unavailable"')
    expect(html).toContain('bookings.handRefund.reasonCardUnavailable')
    expect(html).toContain('data-testid="bookings-hand-refund-row-dep-1-refunded-elsewhere"')
  })

  it('paid at is shown in Hong Kong time', () => {
    expect(paidAtText('2026-12-01T10:31:00Z', 'en')).toContain('18:31')
  })
})

describe('BOOK-018 toasts (UI Feedback States)', () => {
  it('done -> Marked as refunded; conflict or gone -> Already closed; error -> Couldn\'t save', () => {
    expect(handRefundToast({ kind: 'done', deposit: { status: 'refunded_elsewhere' } as never })).toBe('hand_refund_done')
    expect(handRefundToast({ kind: 'conflict' })).toBe('hand_refund_closed')
    expect(handRefundToast({ kind: 'not_found' })).toBe('hand_refund_closed')
    expect(handRefundToast({ kind: 'error' })).toBe('hand_refund_failed')
  })
})

describe('BOOK-018 copy in both locales', () => {
  it('every handRefund key exists in en and zh-HK, with the spec texts', () => {
    const keys = Object.keys(en.bookings.handRefund).sort()
    expect(Object.keys(zhHK.bookings.handRefund).sort()).toEqual(keys)
    expect(zhHK.bookings.handRefund.notice).toBe('{count} 位客人的訂金需要人手退款')
    expect(en.bookings.handRefund.done).toBe('Marked as refunded')
    expect(en.bookings.handRefund.closed).toBe('Already closed')
    expect(en.bookings.handRefund.failed).toBe("Couldn't save, try again")
  })
})
