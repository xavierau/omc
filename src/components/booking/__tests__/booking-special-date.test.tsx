// BOOK-020 (spec AC-2, AC-4, AC-5, AC-6, UI Feedback States; threat R83): the
// /b slot form on a special date: the note above the times (rendered as text:
// a <script> and a URL stay literal), only the date's seatings, the date's
// dining time, the date's deposit line, and the too-large line with the date's N.
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${ns}.${key}:${JSON.stringify(vars)}` : `${ns}.${key}`,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))
vi.mock('@/hooks/use-booking-slot-form', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-booking-slot-form')>()
  return { ...actual, useBookingSlotForm: vi.fn(actual.useBookingSlotForm) }
})

import { EMPTY_BOOKING_HOURS, type BookingHours } from '@/domain/value-objects/booking-hours'
import { depositPlanOf, type DepositPlans } from '@/domain/value-objects/deposit-plan'
import { BookingSlotForm } from '../booking-slot-form'
import { useBookingSlotForm, type SlotFormValues } from '@/hooks/use-booking-slot-form'

const XMAS = '2026-12-24'
const dinner = [{ first: '18:00', last: '21:30' }]
const HOURS: BookingHours = {
  ...EMPTY_BOOKING_HOURS,
  weekly: { mon: dinner, tue: dinner, wed: dinner, thu: dinner, fri: dinner, sat: dinner, sun: dinner },
  special: [{
    date: XMAS, periods: [{ first: '18:00', last: '21:00' }], seatings: ['18:00', '20:30'], tableMinutes: 120, maxPartySize: 6,
    note: { zh_hk: '<script>alert(1)</script> 聖誕套餐', en: 'Menu: https://evil.example/x' },
  }],
}
const PLANS: DepositPlans = {
  normal: depositPlanOf({ enabled: true, mode: 'per_guest', amount: 100, fromPartySize: 1, refundNote: { zh_hk: '', en: '' } }, 'HKD'),
  dates: { [XMAS]: depositPlanOf({ enabled: true, mode: 'per_guest', amount: 200, fromPartySize: 1, refundNote: { zh_hk: '', en: '' } }, 'HKD') },
}

function render(values: Partial<SlotFormValues>) {
  vi.mocked(useBookingSlotForm).mockImplementationOnce(() => ({
    values: { partySize: 4, date: XMAS, time: '', name: '', notes: '', accepted: false, ...values },
    set: () => {}, submitting: false, missing: 'time', submit: async () => {}, outcome: null, changedTime: null,
  }))
  return renderToStaticMarkup(
    <BookingSlotForm token="t" maskedPhone="•••• 4567" maxPartySize={10} retryUrl="https://wa.me/852?text=BOOK" today="2026-12-01"
      schedule={{ hours: HOURS, nowTime: '10:00' }} deposit={PLANS} />
  )
}

describe('/b on a special date', () => {
  it('AC-5/R83: the note above the times, as literal text', () => {
    const html = render({})
    expect(html).toContain('data-testid="booking-date-note"')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; 聖誕套餐')
    expect(html).not.toContain('<script>')
    expect(html).toContain('Menu: https://evil.example/x')
    expect(html).not.toContain('href="https://evil.example')
    expect(html.indexOf('booking-date-note')).toBeLessThan(html.indexOf('booking-slot-1800'))
  })

  it('AC-2: only the two seatings are offered; the date dining time is shown', () => {
    const html = render({})
    expect(html).toContain('data-testid="booking-slot-1800"')
    expect(html).toContain('data-testid="booking-slot-2030"')
    expect(html).not.toContain('data-testid="booking-slot-1830"')
    expect(html).toMatch(/data-testid="booking-table-time".*minutes[^0-9]*120/)
  })

  it('AC-6: the deposit line is the date plan (HK$200 × 4), a normal day the normal plan', () => {
    expect(render({})).toContain('booking.deposit.line:{&quot;amount&quot;:&quot;HK$800&quot;}')
    expect(render({ date: '2026-12-23' })).toContain('booking.deposit.line:{&quot;amount&quot;:&quot;HK$400&quot;}')
  })

  it('AC-4: a party above the date largest gets the too-large line with that N instead of times', () => {
    const html = render({ partySize: 8 })
    expect(html).toContain('data-testid="booking-date-too-large"')
    expect(html).toContain('booking.picker.largeParty:{&quot;max&quot;:6}')
    expect(html).not.toContain('data-testid="booking-slot-1800"')
    expect(html).not.toContain('data-testid="booking-deposit-line"')
    // Review F5: a time picked before the party grew cannot be sent: the bar asks for the party, no deposit label.
    const picked = render({ partySize: 8, time: '20:30' })
    expect(picked).toContain('booking.picker.missing.party')
    expect(picked).not.toContain('booking.deposit.submit')
    expect(picked).toMatch(/data-testid="booking-submit"[^>]*disabled|disabled=""[^>]*data-testid="booking-submit"/)
  })

  it('a normal day shows no note and the normal grid', () => {
    const html = render({ date: '2026-12-23' })
    expect(html).not.toContain('booking-date-note')
    expect(html).toContain('data-testid="booking-slot-1830"')
  })
})
