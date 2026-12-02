// BOOK-020 (spec AC-1, UI Feedback States; R84): a special date's own settings
// in Settings → Special dates: the summary line on the row, the fields under
// "More settings", the server's field errors shown inline, the deposit field
// only while deposits are available, and the form edits (blank = normal).
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next-intl', () => {
  const t = (ns: string) => {
    const fn = (key: string, vars?: Record<string, unknown>) => (vars ? `${ns}.${key}:${JSON.stringify(vars)}` : `${ns}.${key}`)
    fn.has = () => true
    return fn
  }
  return { useTranslations: t }
})

import { EMPTY_BOOKING_HOURS, type BookingHours, type SpecialBookingDate } from '@/domain/value-objects/booking-hours'
import { SpecialDates } from '../booking-settings/special-dates'
import {
  overrideSummary,
  withDeposit,
  withDepositKind,
  withLimit,
  withMaxParty,
  withNote,
  withSeatings,
  withTableMinutes,
  depositLineError,
  moreOpenFor,
} from '../booking-settings/special-date-model'
import { setSpecialOpen } from '../booking-settings/hours-model'
import { toForm, toPayload } from '@/hooks/use-booking-settings'
import { DEFAULT_BOOKING_CONFIG } from '@/domain/value-objects/booking-config'

const XMAS = '2099-12-24'
const OPEN: SpecialBookingDate = { date: XMAS, label: '聖誕', periods: [{ first: '18:00', last: '21:00' }] }
const SET: SpecialBookingDate = {
  ...OPEN, seatings: ['18:00', '20:30'], tableMinutes: 120, maxPartySize: 6, limits: { perSlot: 6, perMeal: null },
  deposit: { enabled: true, mode: 'per_guest', amount: 200, fromPartySize: 1 },
}
const hours = (special: SpecialBookingDate[]): BookingHours => ({ ...EMPTY_BOOKING_HOURS, special })
const ZH = {
  hours: (n: number) => `${n} 小時`, minutes: (n: number) => `${n} 分鐘`, party: (n: number) => `最多 ${n} 位`,
  deposit: (a: number, m: string) => `訂金 $${a}/${m === 'per_guest' ? '位' : '張'}`, noDeposit: '不收訂金', note: '有須知',
}

const render = (special: SpecialBookingDate[], errors: Record<string, string> = {}, depositsAvailable = true) =>
  renderToStaticMarkup(<SpecialDates hours={hours(special)} errors={errors} onEdit={() => {}} depositsAvailable={depositsAvailable} />)

describe('summary line (spec UI states)', () => {
  it('"18:00 / 20:30 · 2 小時 · 最多 6 位 · 訂金 $200/位"', () => {
    expect(overrideSummary(SET, ZH)).toBe('18:00 / 20:30 · 2 小時 · 最多 6 位 · 訂金 $200/位')
    expect(overrideSummary(OPEN, ZH)).toBe('')
    expect(overrideSummary(withDepositKind(OPEN, 'off'), ZH)).toBe('不收訂金')
  })

  it('the row shows it, and "More settings" with every field', () => {
    const html = render([SET])
    expect(html).toContain('data-testid="booking-settings-special-0-summary"')
    for (const id of ['more', 'seatings', 'seating-0', 'seating-add', 'table-time', 'limit-slot', 'limit-meal', 'max-party', 'note-zh_hk', 'note-en', 'deposit-kind', 'deposit-amount', 'deposit-from']) {
      expect(html).toContain(`data-testid="booking-settings-special-0-${id}"`)
    }
  })

  it('a closed date has no "More settings"', () => {
    expect(render([{ ...OPEN, periods: [] }])).not.toContain('booking-settings-special-0-more')
  })
})

describe('inline errors from the PUT', () => {
  it.each([
    ['seatings', 'outside_periods', 'booking-settings-special-0-seatings-error'],
    ['limits.perSlot', 'above_meal', 'booking-settings-special-0-limit-slot-error'],
    ['maxPartySize', 'invalid_party_size', 'booking-settings-special-0-max-party-error'],
    ['deposit.amount', 'invalid', 'booking-settings-special-0-deposit-amount-error'],
    ['note.en', 'too_long', 'booking-settings-special-0-note-en-error'],
  ])('%s → %s next to the field, details open', (field, code, testId) => {
    const html = render([SET], { [`bookingHours.special.${XMAS}.${field}`]: code })
    expect(html).toContain(`data-testid="${testId}"`)
    expect(html).toMatch(/<details[^>]*open=""/)
  })
})

describe('R84: deposits unavailable → no deposit field', () => {
  it('hidden', () => {
    expect(render([SET], {}, false)).not.toContain('booking-settings-special-0-deposit')
  })
})

describe('form edits: blank = normal', () => {
  it('each setter sets and clears its field', () => {
    expect(withTableMinutes(withTableMinutes(OPEN, 120), null)).toEqual(OPEN)
    expect(withMaxParty(withMaxParty(OPEN, '6'), '')).toEqual(OPEN)
    expect(withLimit(withLimit(OPEN, 'perSlot', '6'), 'perSlot', '')).toEqual(OPEN)
    expect(withNote(withNote(OPEN, 'en', 'x'), 'en', '')).toEqual(OPEN)
    expect(withSeatings(OPEN, [])).toEqual(OPEN)
    expect(withDepositKind(withDepositKind(OPEN, 'on'), 'normal')).toEqual(OPEN)
    expect(withDeposit(withDepositKind(OPEN, 'on'), { amount: '200', mode: 'per_booking' }).deposit).toEqual({ enabled: true, mode: 'per_booking', amount: 200, fromPartySize: 1 })
  })

  it('review F4: "No deposit" after clearing from-party-size saves a valid off rule; the hidden fields\' errors show on the deposit line', () => {
    const cleared = withDeposit(withDepositKind(OPEN, 'on'), { amount: '200', fromPartySize: '' })
    expect(withDepositKind(cleared, 'off').deposit).toEqual({ enabled: false, mode: 'per_guest', amount: 200, fromPartySize: 1 })
    const off = withDepositKind(OPEN, 'off')
    const html = render([off], { [`bookingHours.special.${XMAS}.deposit.fromPartySize`]: 'invalid' })
    expect(html).toMatch(/data-testid="booking-settings-special-0-deposit-error"[^>]*>[^<]*errors\.invalid/)
  })

  it('closing a date drops its overrides', () => {
    expect(setSpecialOpen(hours([SET]), 0, false).special[0]).toEqual({ date: XMAS, label: '聖誕', periods: [] })
  })

  it('the save leaves out a seating row not filled in', () => {
    const form = toForm({ ...DEFAULT_BOOKING_CONFIG, mode: 'simple', bookingHours: hours([{ ...SET, seatings: ['18:00', ''] }]) })
    const payload = toPayload(form) as { bookingHours: BookingHours }
    expect(payload.bookingHours.special[0].seatings).toEqual(['18:00'])
  })
})

describe('review F4: no deposit error is ever hidden', () => {
  const K = (f: string) => `bookingHours.special.${XMAS}.deposit${f}`
  it('off / as usual: amount and from-party-size errors go on the deposit line; on: they stay on their fields', () => {
    expect(depositLineError({ [K('.fromPartySize')]: 'invalid' }, XMAS, 'off')).toBe('invalid')
    expect(depositLineError({ [K('.amount')]: 'invalid' }, XMAS, 'normal')).toBe('invalid')
    expect(depositLineError({ [K('.amount')]: 'invalid' }, XMAS, 'on')).toBeNull()
    expect(depositLineError({ [K('')]: 'unknown_field:x' }, XMAS, 'on')).toBe('unknown_field:x')
    expect(depositLineError({ [K('.mode')]: 'invalid' }, XMAS, 'on')).toBe('invalid')
    expect(depositLineError({ [`bookingHours.special.2099-12-25.deposit.amount`]: 'invalid' }, XMAS, 'off')).toBeNull()
  })
})

describe('review F7: "More settings" state when rows shift', () => {
  it('the same date keeps its state; a different date at the index starts closed, or open on its own errors', () => {
    const shown = { date: XMAS, open: true }
    expect(moreOpenFor(shown, XMAS, false)).toBe(shown)
    expect(moreOpenFor(shown, '2099-12-31', false)).toEqual({ date: '2099-12-31', open: false })
    expect(moreOpenFor(shown, '2099-12-31', true)).toEqual({ date: '2099-12-31', open: true })
  })
})
