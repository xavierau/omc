/**
 * BOOK-017: a refund_failed deposit on a staff row says why; a closed card
 * hides Retry; "Refunded another way" is offered on every refund_failed
 * deposit (not a late-payment one) and opens the in-app confirm step; the
 * refunded_elsewhere badge; both locales carry every new string.
 */
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${ns}.${key}:${JSON.stringify(vars)}` : `${ns}.${key}`,
  useLocale: () => 'en',
}))
vi.mock('@/infrastructure/supabase/client', () => ({ createServerSupabaseClient: vi.fn() }))

import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'
import { BookingRow } from '../booking-row'
import { StaffBookingContext, closeElsewhereFor, depositMoveToast, type RefundedElsewhereState, type StaffBookingActions } from '../bookings/use-staff-booking'
import type { BookingDepositView } from '@/domain/entities/booking-request'
import type { BookingItem } from '@/hooks/use-bookings'

const deposit = (over: Partial<BookingDepositView>): BookingDepositView => ({
  status: 'refund_failed', amount: { amountMinor: 40000, currency: 'HKD' }, refundReason: 'staff', decidedAt: null,
  holdExpiresAt: '2026-11-27T02:58:00Z', refundFailure: 'other', ...over,
})
const booking = (d: BookingDepositView): BookingItem => ({
  id: 'b1', restaurantId: 'r', memberId: null, phone: '+85291234567', name: 'Mr Lam', partySize: 4, bookingDate: '2026-11-28',
  bookingTime: '19:00', notes: null, status: 'cancelled', declineReason: null, decidedBy: 'u', decidedAt: null, source: 'staff',
  campaignId: null, createdAt: '2026-11-20T00:00:00Z', decisionMessageStatus: null, editVersion: 2, createdBy: 'u', notifyDiner: true,
  checkedInAt: null, deposit: d,
})
const actions: StaffBookingActions = {
  openNew: vi.fn(), openEdit: vi.fn(), openCancel: vi.fn(), checkIn: vi.fn(async () => {}), checkInBusy: new Set(), checkInRefused: null,
  depositMove: vi.fn(async () => {}), openRefundedElsewhere: vi.fn(), copyDepositLink: vi.fn(async () => {}), depositBusy: new Set(),
  saveTable: vi.fn(async () => ({ kind: 'error' as const })),
}
const row = (d: BookingDepositView) =>
  renderToStaticMarkup(
    <StaffBookingContext.Provider value={actions}>
      <ul><BookingRow booking={booking(d)} busy={false} undelivered={false} onDecide={() => {}} /></ul>
    </StaffBookingContext.Provider>
  )

describe('BOOK-017: a refund the provider failed, on a staff row', () => {
  it('closed card: the card reason line, NO Retry, Refunded another way', () => {
    const html = row(deposit({ refundFailure: 'card_unavailable' }))
    expect(html).toContain('data-testid="booking-row-b1-deposit-failure"')
    expect(html).toContain('data-reason="card_unavailable"')
    expect(html).toContain('bookings.deposit.failureCardUnavailable')
    expect(html).not.toContain('booking-row-b1-refund-retry')
    expect(html).toContain('data-testid="booking-row-b1-refunded-elsewhere"')
  })

  it('any other failure: the existing failed text, Retry and Refunded another way', () => {
    const html = row(deposit({ refundFailure: 'other' }))
    expect(html).toContain('data-reason="other"')
    expect(html).toContain('bookings.deposit.refundFailed')
    expect(html).toContain('data-testid="booking-row-b1-refund-retry"')
    expect(html).toContain('data-testid="booking-row-b1-refunded-elsewhere"')
  })

  it('a late-payment refund that failed: no Refunded another way (the sweep owns it)', () => {
    expect(row(deposit({ refundReason: 'late_payment' }))).not.toContain('booking-row-b1-refunded-elsewhere')
  })

  it('refunded_elsewhere: its badge, nothing more to choose', () => {
    const html = row(deposit({ status: 'refunded_elsewhere', refundFailure: null }))
    expect(html).toContain('data-state="refunded_elsewhere"')
    expect(html).toContain('bookings.deposit.state.refunded_elsewhere:{&quot;amount&quot;:&quot;HK$400&quot;}')
    expect(html).not.toContain('deposit-actions')
  })

  it('the toast after the move', () => {
    expect(depositMoveToast({ kind: 'done', deposit: deposit({ status: 'refunded_elsewhere' }) })).toBe('refunded_elsewhere')
    expect(depositMoveToast({ kind: 'conflict' })).toBe('deposit_conflict')
  })

  it.each([['en', en], ['zh-HK', zhHK]] as const)('%s carries every new string', (_locale, messages) => {
    const d = (messages as { bookings: { deposit: Record<string, unknown> & { state: Record<string, string> } } }).bookings.deposit
    expect(d.state.refunded_elsewhere).toMatch(/\{amount\}/)
    for (const key of ['failureCardUnavailable', 'refundedElsewhere', 'refundedElsewhereConfirm', 'refundedElsewhereMark', 'refundedElsewhereBack', 'refundedElsewhereDone']) {
      expect(typeof d[key] === 'string' && (d[key] as string).length > 0).toBe(true)
    }
  })

  it('the English copy is the one the owner ruled', () => {
    expect(en.bookings.deposit.failureCardUnavailable).toBe("The guest's card is closed, so this refund can't go through. Refund the guest another way, then mark it here.")
    expect(en.bookings.deposit.refundedElsewhere).toBe('Refunded another way')
    expect(en.bookings.deposit.refundedElsewhereConfirm).toBe('Mark this deposit as refunded another way? Do this only after you have refunded the guest yourself.')
  })
})

describe('BOOK-017 R1 F7: a finished save closes only its own dialog', () => {
  const state = (id: string, saving = false): RefundedElsewhereState => ({ booking: { ...booking(deposit({})), id }, saving })

  it('the dialog of the booking that was saved closes', () => {
    expect(closeElsewhereFor('b1')(state('b1', true))).toBeNull()
  })

  it("a dialog staff opened for another booking while the save was in flight stays open", () => {
    const other = state('b2')
    expect(closeElsewhereFor('b1')(other)).toBe(other)
  })

  it('no dialog open: stays closed', () => {
    expect(closeElsewhereFor('b1')(null)).toBeNull()
  })
})
