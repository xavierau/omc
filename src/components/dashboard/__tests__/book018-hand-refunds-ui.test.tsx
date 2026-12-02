/**
 * BOOK-018 (spec AC-1, AC-4, UI Feedback States): the "refund by hand" notice
 * shows only with a count; each list row carries guest, phone, amount, booking
 * date and time, when they paid and the closed-card reason, and its
 * "Refunded another way"; the status line for done / already closed / error
 * (in the list: the page toast would sit under its backdrop); both locales
 * carry every new string.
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
import { HandRefundNotice, HandRefundRow, HandRefundStatus, paidAtText } from '../bookings/hand-refunds'
import { handRefundOutcome, runOnce } from '../bookings/use-hand-refunds'
import { parseHandRefund } from '../bookings/staff-booking-api'
import type { HandRefundDeposit } from '@/domain/ports/booking-deposit'

const deposit: HandRefundDeposit = {
  depositId: 'dep-1', bookingId: 'b-1', bookingStatus: 'lapsed', name: 'Chan Tai Man', phone: '+85291230018', amount: { amountMinor: 40000, currency: 'HKD' },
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
    expect(html).toContain('data-testid="bookings-hand-refund-row-dep-1-booking-status"')
    expect(html).toContain('data-status="lapsed"')
    expect(html).toContain('bookings.handRefund.bookingStatus:{&quot;status&quot;:&quot;bookings.status.lapsed&quot;}')
    expect(html).toContain('data-reason="card_unavailable"')
    expect(html).toContain('bookings.handRefund.reasonCardUnavailable')
    expect(html).toContain('data-testid="bookings-hand-refund-row-dep-1-refunded-elsewhere"')
  })

  it('the sweep gave up: its own reason line; a cancelled booking shows its status', () => {
    const html = renderToStaticMarkup(<ul><HandRefundRow d={{ ...deposit, reason: 'gave_up', bookingStatus: 'cancelled' }} disabled={false} onAsk={() => {}} /></ul>)
    expect(html).toContain('data-reason="gave_up"')
    expect(html).toContain('bookings.handRefund.reasonGaveUp')
    expect(html).toContain('data-status="cancelled"')
  })

  it('paid at is shown in Hong Kong time', () => {
    expect(paidAtText('2026-12-01T10:31:00Z', 'en')).toContain('18:31')
  })
})

describe('BOOK-018 status line (UI Feedback States)', () => {
  it("done -> Marked as refunded; conflict -> Already closed; 404 or error -> Couldn't save (review F6)", () => {
    expect(handRefundOutcome({ kind: 'done', deposit: { status: 'refunded_elsewhere' } as never })).toBe('done')
    expect(handRefundOutcome({ kind: 'conflict' })).toBe('closed')
    expect(handRefundOutcome({ kind: 'not_found' })).toBe('failed')
    expect(handRefundOutcome({ kind: 'error' })).toBe('failed')
  })

  it('renders the answer with its kind, and nothing before any', () => {
    expect(renderToStaticMarkup(<HandRefundStatus outcome={null} />)).toBe('')
    for (const kind of ['done', 'closed', 'failed'] as const) {
      const html = renderToStaticMarkup(<HandRefundStatus outcome={kind} />)
      expect(html).toContain('data-testid="bookings-hand-refund-status"')
      expect(html).toContain(`data-kind="${kind}"`)
      expect(html).toContain(`bookings.handRefund.${kind}`)
    }
  })
})

describe('BOOK-018 review F4: a double press sends one request', () => {
  it('a second run while the first is in flight does not run; after it ends, the next one does', async () => {
    const flag = { current: false }
    let release: () => void = () => {}
    let runs = 0
    const work = () => new Promise<void>((resolve) => { runs++; release = resolve })
    const first = runOnce(flag, work)
    expect(await runOnce(flag, work)).toBe(false)
    expect(runs).toBe(1)
    release()
    expect(await first).toBe(true)
    const third = runOnce(flag, async () => { runs++ })
    expect(await third).toBe(true)
    expect(runs).toBe(2)
  })
})

describe('BOOK-018 review F5: each list element is validated', () => {
  it('keeps a well-formed element and drops malformed ones', () => {
    expect(parseHandRefund(deposit)).toEqual(deposit)
    expect(parseHandRefund({ ...deposit, name: null, phone: null, paidAt: null })).toMatchObject({ name: null, phone: null, paidAt: null })
    for (const bad of [
      null, 'x', { ...deposit, depositId: 1 }, { ...deposit, reason: 'other' }, { ...deposit, bookingStatus: 'gone' },
      { ...deposit, amount: { amountMinor: '400', currency: 'HKD' } }, { ...deposit, amount: null }, { ...deposit, bookingTime: undefined },
      { ...deposit, bookingStatus: 'toString' },
    ]) {
      expect(parseHandRefund(bad)).toBeNull()
    }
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
