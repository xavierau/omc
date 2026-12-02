/**
 * BOOK-020 (spec AC-1, UI Feedback States): pure edits and the summary line
 * for a special date's own settings in the settings form. Blank = the normal
 * setting, so clearing a field removes it from the date. Nothing here saves;
 * the server validates every field on Save (R82) and its errors come back
 * under `bookingHours.special.<date>.<field>`.
 */
import type { SpecialBookingDate, SpecialDateDeposit, TableMinutes } from '@/domain/value-objects/booking-hours'
import { DEPOSIT_MAX_WHOLE, DEPOSIT_PARTY_MAX, DEPOSIT_PARTY_MIN, type DepositMode } from '@/domain/value-objects/deposit-rule'

export type OverrideField = 'seatings' | 'tableMinutes' | 'limits.perSlot' | 'limits.perMeal' | 'maxPartySize' | 'note.zh_hk' | 'note.en' | 'deposit'

/** '' or anything not a whole number = blank; else the number (the server range-checks it). */
export function wholeOrBlank(value: string): number | undefined {
  const v = value.trim()
  return /^\d+$/.test(v) ? Number(v) : undefined
}

/** A copy of the date without `key` when `value` is blank. */
function setOrDrop<K extends keyof SpecialBookingDate>(s: SpecialBookingDate, key: K, value: SpecialBookingDate[K] | undefined): SpecialBookingDate {
  const next = { ...s }
  if (value === undefined) delete next[key]
  else next[key] = value
  return next
}

export const withTableMinutes = (s: SpecialBookingDate, minutes: TableMinutes | null) => setOrDrop(s, 'tableMinutes', minutes ?? undefined)

export const withMaxParty = (s: SpecialBookingDate, value: string) => setOrDrop(s, 'maxPartySize', wholeOrBlank(value))

export function withLimit(s: SpecialBookingDate, field: 'perSlot' | 'perMeal', value: string): SpecialBookingDate {
  const limits = { perSlot: s.limits?.perSlot ?? null, perMeal: s.limits?.perMeal ?? null, [field]: wholeOrBlank(value) ?? null }
  return setOrDrop(s, 'limits', limits.perSlot === null && limits.perMeal === null ? undefined : limits)
}

export function withNote(s: SpecialBookingDate, lang: 'zh_hk' | 'en', value: string): SpecialBookingDate {
  const note = { zh_hk: s.note?.zh_hk ?? '', en: s.note?.en ?? '', [lang]: value }
  return setOrDrop(s, 'note', note.zh_hk === '' && note.en === '' ? undefined : note)
}

/** Seatings as typed ('' = a row still being filled in; left out of the save). */
export const withSeatings = (s: SpecialBookingDate, seatings: string[]) => setOrDrop(s, 'seatings', seatings.length > 0 ? seatings : undefined)

export type DepositKind = 'normal' | 'off' | 'on'

export const depositKindOf = (s: SpecialBookingDate): DepositKind => (!s.deposit ? 'normal' : s.deposit.enabled ? 'on' : 'off')

const NEW_DEPOSIT: SpecialDateDeposit = { enabled: true, mode: 'per_guest', amount: 0, fromPartySize: 1 }

export function withDepositKind(s: SpecialBookingDate, kind: DepositKind): SpecialBookingDate {
  if (kind === 'normal') return setOrDrop(s, 'deposit', undefined)
  const base = s.deposit ?? NEW_DEPOSIT
  return setOrDrop(s, 'deposit', kind === 'off' ? offDeposit(base) : { ...base, enabled: true })
}

/** An off rule hides amount and from-party-size, so it carries only values the save accepts (else 0 and 1). */
function offDeposit(base: SpecialDateDeposit): SpecialDateDeposit {
  const amount = Number.isInteger(base.amount) && base.amount >= 0 && base.amount <= DEPOSIT_MAX_WHOLE ? base.amount : 0
  const from = Number.isInteger(base.fromPartySize) && base.fromPartySize >= DEPOSIT_PARTY_MIN && base.fromPartySize <= DEPOSIT_PARTY_MAX
  return { enabled: false, mode: base.mode, amount, fromPartySize: from ? base.fromPartySize : 1 }
}

export function withDeposit(s: SpecialBookingDate, patch: { mode?: DepositMode; amount?: string; fromPartySize?: string }): SpecialBookingDate {
  const base = s.deposit ?? NEW_DEPOSIT
  return setOrDrop(s, 'deposit', {
    ...base,
    ...(patch.mode ? { mode: patch.mode } : {}),
    ...(patch.amount !== undefined ? { amount: wholeOrBlank(patch.amount) ?? 0 } : {}),
    ...(patch.fromPartySize !== undefined ? { fromPartySize: wholeOrBlank(patch.fromPartySize) ?? 0 } : {}),
  })
}

export interface SummaryCopy {
  hours(n: number): string
  minutes(n: number): string
  party(n: number): string
  deposit(amount: number, mode: DepositMode): string
  noDeposit: string
  note: string
}

/** Spec UI states: "18:00 / 20:30 · 2 小時 · 最多 6 位 · 訂金 $200/位"; '' when the date sets nothing. */
export function overrideSummary(s: SpecialBookingDate, c: SummaryCopy): string {
  const parts = [
    ...(s.seatings?.some((t) => t !== '') ? [s.seatings.filter((t) => t !== '').join(' / ')] : []),
    ...(s.tableMinutes ? [s.tableMinutes % 60 === 0 ? c.hours(s.tableMinutes / 60) : c.minutes(s.tableMinutes)] : []),
    ...(s.maxPartySize ? [c.party(s.maxPartySize)] : []),
    ...(s.deposit ? [s.deposit.enabled ? c.deposit(s.deposit.amount, s.deposit.mode) : c.noDeposit] : []),
    ...(s.note ? [c.note] : []),
  ]
  return parts.join(' · ')
}

/**
 * Review F4: the deposit line's error: any `deposit` / `deposit.*` error of the
 * date that no visible field shows (amount and from-party-size show their own
 * only while the date's deposit is on).
 */
export function depositLineError(errors: Record<string, string>, date: string, kind: DepositKind): string | null {
  const prefix = `bookingHours.special.${date}.deposit`
  const byField = kind === 'on' ? [`${prefix}.amount`, `${prefix}.fromPartySize`] : []
  const key = Object.keys(errors).find((k) => (k === prefix || k.startsWith(`${prefix}.`)) && !byField.includes(k))
  return key ? errors[key] : null
}

/** Whether a special date row's "More settings" is open, and for which date. */
export interface MoreOpen {
  date: string
  open: boolean
}

/**
 * Review F7: rows are keyed by index, since a date key would remount the row
 * (and drop focus) on each keystroke in its date field. When a different date
 * takes this index (a row above removed), it starts closed, or open on its own
 * errors. The same date keeps its state (the same object back).
 */
export function moreOpenFor(shown: MoreOpen, date: string, anyError: boolean): MoreOpen {
  return shown.date === date ? shown : { date, open: anyError }
}
