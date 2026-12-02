/**
 * BOOK-009 (plan D1): a restaurant's structured booking hours,
 * `booking_config.bookingHours` (JSONB, no migration). `null` = not
 * configured: every channel behaves as before BOOK-009 (spec AC-5).
 *
 * Shaped as one value so a future location record can own it. Times are Hong
 * Kong wall-clock `HH:MM`; a period's `first`/`last` are the first and last
 * BOOKING times (not opening/closing). Slots step from `first` by
 * `intervalMinutes` up to `last` inclusive. A special date overrides its
 * weekday; `periods: []` = closed.
 *
 * `resolveBookingHours` never throws (like `resolveBookingConfig`): it
 * resolves the stored blob field by field, and anything that leaves the
 * restaurant's times unknowable (not an object, no weekly table, a malformed
 * period) resolves the whole value to null.
 *
 * BOOK-009 F1 (P2-1 ruling, 2026-11-20): `scheduleEnabled` is the "Use
 * booking hours" switch. Off → the slot rules bind no channel (any time, as
 * BOOK-001), while terms, info and table time still apply. Stored without it
 * (before F1) → on only when some weekday or special date has a period.
 */
import { isGuestLimit, resolveBookingLimits, type BookingLimits } from './booking-limits'
import { isSafeHttpsUrl } from './safe-https-url'
import { validateDepositRule, type DepositMode } from './deposit-rule'

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export type IntervalMinutes = 15 | 30 | 60
export type NoticeHours = 0 | 1 | 2 | 3 | 6 | 12 | 24
export type AheadDays = 7 | 14 | 30 | 60 | 90
export type TableMinutes = 90 | 120 | 150 | 180
export type BookingHoursLanguage = 'zh_hk' | 'en'

export interface BookingPeriod {
  label?: string
  /** HH:MM, the first booking time. */
  first: string
  /** HH:MM, the last booking time (≥ first, ≤ 23:45). */
  last: string
}

/** BOOK-020: a special date's own deposit rule (the restaurant's refund note still applies). */
export interface SpecialDateDeposit {
  enabled: boolean
  mode: DepositMode
  amount: number
  fromPartySize: number
}

/** BOOK-020 (R83): the guest note, plain text per language; '' = none in that language. */
export type SpecialDateNote = Record<BookingHoursLanguage, string>

/**
 * BOOK-020 (spec AC-1): what an OPEN special date may set for itself. Each
 * absent field (a limit: null) = the restaurant's normal setting that day.
 */
export interface SpecialDateOverrides {
  /** Fixed seating times, HH:MM ascending, each inside one of the date's periods; only these are bookable. */
  seatings?: string[]
  tableMinutes?: TableMinutes
  limits?: BookingLimits
  maxPartySize?: number
  note?: SpecialDateNote
  deposit?: SpecialDateDeposit
}

export interface SpecialBookingDate extends SpecialDateOverrides {
  /** YYYY-MM-DD */
  date: string
  label?: string
  /** [] = closed that day (a closed date takes no overrides). */
  periods: BookingPeriod[]
}

export interface BookingHours {
  /** P2-1: the schedule switch; false = any time (slot rules skipped on every channel). */
  scheduleEnabled: boolean
  weekly: Record<Weekday, BookingPeriod[]>
  intervalMinutes: IntervalMinutes
  noticeHours: NoticeHours
  aheadDays: AheadDays
  special: SpecialBookingDate[]
  tableMinutes: TableMinutes | null
  /** '' = none; either set means a diner must accept them to book. */
  terms: Record<BookingHoursLanguage, string>
  /** Shown on the booking page; '' = none. */
  info: { address: string; phone: string; mapUrl: string }
  /** BOOK-010: guest limits; absent = no limit (spec AC-3). */
  limits?: BookingLimits
}

export const WEEKDAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
export const INTERVAL_OPTIONS: readonly IntervalMinutes[] = [15, 30, 60]
export const NOTICE_OPTIONS: readonly NoticeHours[] = [0, 1, 2, 3, 6, 12, 24]
export const AHEAD_OPTIONS: readonly AheadDays[] = [7, 14, 30, 60, 90]
export const TABLE_MINUTES_OPTIONS: readonly TableMinutes[] = [90, 120, 150, 180]
export const HOURS_LANGUAGES: readonly BookingHoursLanguage[] = ['zh_hk', 'en']

export const TERMS_MAX_CHARS = 1000
export const ADDRESS_MAX_CHARS = 200
export const PHONE_MAX_CHARS = 30
export const PERIOD_LABEL_MAX_CHARS = 30
export const MAX_PERIODS_PER_DAY = 4
export const MAX_SPECIAL_DATES = 100
/** Spec: no period crosses midnight; the last booking is at most 23:45. */
export const LATEST_BOOKING_TIME = '23:45'
/** The largest party a restaurant may set (BOOK-001); moved here for BOOK-020's per-date override. */
export const MAX_PARTY_SIZE_LIMIT = 100
export const isPartyMax = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_PARTY_SIZE_LIMIT
/** BOOK-020 (R83): per language. */
export const SPECIAL_NOTE_MAX_CHARS = 500
/** BOOK-020: at most this many fixed seatings on one date. */
export const MAX_SEATINGS_PER_DAY = 12

/** The starting point the settings form offers when hours are first turned on (spec Open Question 2: empty). */
export const EMPTY_BOOKING_HOURS: BookingHours = {
  scheduleEnabled: true,
  weekly: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] },
  intervalMinutes: 30,
  noticeHours: 2,
  aheadDays: 30,
  special: [],
  tableMinutes: null,
  terms: { zh_hk: '', en: '' },
  info: { address: '', phone: '', mapUrl: '' },
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
export const isBookingTime = (v: unknown): v is string => typeof v === 'string' && TIME.test(v)
export const isOption = <T>(options: readonly T[], v: unknown): v is T => options.includes(v as T)
/** Characters as Postgres `char_length` counts them (code points). */
export const charLength = (s: string) => [...s].length

const asRecord = (raw: unknown) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null) as Record<string, unknown> | null
const text = (raw: unknown, max: number) => (typeof raw === 'string' ? [...raw.trim()].slice(0, max).join('') : '')

function resolveLabel(raw: unknown): { label?: string } {
  const label = text(raw, PERIOD_LABEL_MAX_CHARS)
  return label === '' ? {} : { label }
}

/** null when the list or any period in it is malformed. */
function resolvePeriods(raw: unknown): BookingPeriod[] | null {
  if (!Array.isArray(raw)) return null
  const periods: BookingPeriod[] = []
  for (const item of raw) {
    const p = asRecord(item)
    if (!p || !isBookingTime(p.first) || !isBookingTime(p.last)) return null
    periods.push({ ...resolveLabel(p.label), first: p.first, last: p.last })
  }
  return periods
}

function resolveWeekly(raw: unknown): BookingHours['weekly'] | null {
  const r = asRecord(raw)
  if (!r) return null
  const weekly = {} as BookingHours['weekly']
  for (const day of WEEKDAYS) {
    const periods = r[day] === undefined ? [] : resolvePeriods(r[day])
    if (!periods) return null
    weekly[day] = periods
  }
  return weekly
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** R83: control characters out (line breaks kept), trimmed, at most SPECIAL_NOTE_MAX_CHARS. */
export function plainNote(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '').trim()
}

export const insidePeriods = (periods: readonly BookingPeriod[], time: string) => periods.some((p) => p.first <= time && time <= p.last)

function resolveSeatings(raw: unknown, periods: BookingPeriod[]): { seatings?: string[] } {
  if (!Array.isArray(raw)) return {}
  const seatings = [...new Set(raw.filter((t): t is string => isBookingTime(t) && insidePeriods(periods, t)))].sort().slice(0, MAX_SEATINGS_PER_DAY)
  return seatings.length > 0 ? { seatings } : {}
}

function resolveLimitsOverride(raw: unknown): { limits?: BookingLimits } {
  const r = asRecord(raw)
  if (!r) return {}
  const limits = { perSlot: isGuestLimit(r.perSlot) ? r.perSlot : null, perMeal: isGuestLimit(r.perMeal) ? r.perMeal : null }
  return limits.perSlot === null && limits.perMeal === null ? {} : { limits }
}

function resolveNote(raw: unknown): { note?: SpecialDateNote } {
  const r = asRecord(raw)
  if (!r) return {}
  const one = (v: unknown) => (typeof v === 'string' ? [...plainNote(v)].slice(0, SPECIAL_NOTE_MAX_CHARS).join('') : '')
  const note = { zh_hk: one(r.zh_hk), en: one(r.en) }
  return note.zh_hk === '' && note.en === '' ? {} : { note }
}

/** A malformed stored override is dropped (normal setting), never a guessed amount (BOOK-014 R53). */
function resolveDepositOverride(raw: unknown): { deposit?: SpecialDateDeposit } {
  const r = asRecord(raw)
  if (!r) return {}
  const parsed = validateDepositRule({ ...r, refundNote: { zh_hk: '', en: '' } })
  if (!parsed.ok) return {}
  const { enabled, mode, amount, fromPartySize } = parsed.rule
  return { deposit: { enabled, mode, amount, fromPartySize } }
}

/** BOOK-020: the overrides of an open date, field by field; a closed date keeps none. */
function resolveOverrides(s: Record<string, unknown>, periods: BookingPeriod[]): SpecialDateOverrides {
  if (periods.length === 0) return {}
  return {
    ...resolveSeatings(s.seatings, periods),
    ...(isOption(TABLE_MINUTES_OPTIONS, s.tableMinutes) ? { tableMinutes: s.tableMinutes } : {}),
    ...resolveLimitsOverride(s.limits),
    ...(isPartyMax(s.maxPartySize) ? { maxPartySize: s.maxPartySize } : {}),
    ...resolveNote(s.note),
    ...resolveDepositOverride(s.deposit),
  }
}

/** A malformed special date is dropped; the rest of the list stands. */
function resolveSpecial(raw: unknown): SpecialBookingDate[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    const s = asRecord(item)
    const periods = s ? resolvePeriods(s.periods) : null
    if (!s || !periods || !isCalendarDate(s.date)) return []
    return [{ date: s.date, ...resolveLabel(s.label), periods, ...resolveOverrides(s, periods) }]
  })
}

function resolveTexts(raw: unknown): BookingHours['terms'] {
  const r = asRecord(raw) ?? {}
  return { zh_hk: text(r.zh_hk, TERMS_MAX_CHARS), en: text(r.en, TERMS_MAX_CHARS) }
}

function resolveInfo(raw: unknown): BookingHours['info'] {
  const r = asRecord(raw) ?? {}
  const mapUrl = text(r.mapUrl, 2048)
  // P3-1: re-checked on read, like externalUrl (BOOK-001 R14): only an https link reaches the page.
  return { address: text(r.address, ADDRESS_MAX_CHARS), phone: text(r.phone, PHONE_MAX_CHARS), mapUrl: isSafeHttpsUrl(mapUrl) ? mapUrl : '' }
}

/** Some weekday or special date has a period (the pre-F1 meaning of "hours are on"). */
export function hasAnyPeriod(hours: Pick<BookingHours, 'weekly' | 'special'>): boolean {
  return WEEKDAYS.some((d) => hours.weekly[d].length > 0) || hours.special.some((s) => s.periods.length > 0)
}

export function resolveBookingHours(raw: unknown): BookingHours | null {
  const r = asRecord(raw)
  const weekly = r ? resolveWeekly(r.weekly) : null
  if (!r || !weekly) return null
  const d = EMPTY_BOOKING_HOURS
  const special = resolveSpecial(r.special)
  const limits = resolveBookingLimits(r.limits)
  return {
    scheduleEnabled: typeof r.scheduleEnabled === 'boolean' ? r.scheduleEnabled : hasAnyPeriod({ weekly, special }),
    weekly,
    intervalMinutes: isOption(INTERVAL_OPTIONS, r.intervalMinutes) ? r.intervalMinutes : d.intervalMinutes,
    noticeHours: isOption(NOTICE_OPTIONS, r.noticeHours) ? r.noticeHours : d.noticeHours,
    aheadDays: isOption(AHEAD_OPTIONS, r.aheadDays) ? r.aheadDays : d.aheadDays,
    special,
    tableMinutes: isOption(TABLE_MINUTES_OPTIONS, r.tableMinutes) ? r.tableMinutes : null,
    terms: resolveTexts(r.terms),
    info: resolveInfo(r.info),
    ...(limits ? { limits } : {}),
  }
}

/** Spec S1.7: either language set → the diner must accept the terms. */
export function termsRequired(hours: Pick<BookingHours, 'terms'> | null | undefined): boolean {
  return !!hours && (hours.terms.zh_hk !== '' || hours.terms.en !== '')
}

/**
 * Spec AC-10: the exact text a diner accepted, stored on the booking. The
 * booking page is bilingual, so both set languages are kept (zh-HK first).
 */
export function termsSnapshot(hours: BookingHours | null): string | null {
  if (!hours || !termsRequired(hours)) return null
  return HOURS_LANGUAGES.map((lang) => hours.terms[lang]).filter((t) => t !== '').join('\n\n')
}

/** Spec S1.4: dates before `today` drop out of the list the admin sees. */
export function withoutPastSpecialDates(hours: BookingHours, today: string): BookingHours {
  return { ...hours, special: hours.special.filter((s) => s.date >= today) }
}

/** P2-1: the hours whose slot rules bind every channel now; null when unset or the schedule switch is off. */
export function activeSchedule(hours: BookingHours | null | undefined): BookingHours | null {
  return hours && hours.scheduleEnabled ? hours : null
}

/** P2-1: terms, restaurant info or table time, which apply with the schedule on or off. */
export function hasBookingDetails(hours: BookingHours): boolean {
  const { info } = hours
  return termsRequired(hours) || hours.tableMinutes !== null || info.address !== '' || info.phone !== '' || info.mapUrl !== ''
}

/**
 * P2-1 (spec AC-5): null when nothing in the value has an effect (schedule
 * off and no terms, info or table time), so it behaves exactly as unset.
 */
export function bookingHoursInEffect(hours: BookingHours | null | undefined): BookingHours | null {
  return hours && (hours.scheduleEnabled || hasBookingDetails(hours)) ? hours : null
}

/** BOOK-020: the special date for `date`, or null. */
export function specialDateOf(hours: Pick<BookingHours, 'special'>, date: string): SpecialBookingDate | null {
  return hours.special.find((s) => s.date === date) ?? null
}

/** BOOK-020 × BOOK-021 (R79): the hours with no special date's own deposit (what a restaurant with deposits off sees). */
export function withoutDateDeposits(hours: BookingHours): BookingHours {
  return { ...hours, special: hours.special.map(({ deposit: _deposit, ...rest }) => rest) }
}

/**
 * BOOK-020 × BOOK-021 (R79): each open date in `next` gets back the deposit
 * `stored` held for the same date, so a save while deposits are off never
 * changes a date's stored rule (it returns when the switch is on again).
 */
export function keepDateDeposits(next: BookingHours, stored: BookingHours | null | undefined): BookingHours {
  return {
    ...next,
    special: next.special.map(({ deposit: _deposit, ...rest }) => {
      const kept = rest.periods.length > 0 && stored ? specialDateOf(stored, rest.date)?.deposit : undefined
      return kept ? { ...rest, deposit: kept } : rest
    }),
  }
}

/** BOOK-020: an open special date's fixed seatings, or null (the period grid applies). */
export function seatingsOn(hours: Pick<BookingHours, 'special'>, date: string): string[] | null {
  const special = specialDateOf(hours, date)
  return special && special.periods.length > 0 && special.seatings?.length ? special.seatings : null
}

/**
 * BOOK-020 (spec AC-3): the hours as they apply on `date`: an open special
 * date's dining time and limits replace the normal ones (a blank limit keeps
 * the normal one). Every per-date room rule reads its hours through this.
 */
export function hoursOn(hours: BookingHours, date: string): BookingHours {
  const special = specialDateOf(hours, date)
  if (!special || special.periods.length === 0) return hours
  const { tableMinutes, limits } = special
  if (tableMinutes === undefined && !limits) return hours
  const normal = hours.limits ?? { perSlot: null, perMeal: null }
  return {
    ...hours,
    tableMinutes: tableMinutes ?? hours.tableMinutes,
    ...(limits ? { limits: { perSlot: limits.perSlot ?? normal.perSlot, perMeal: limits.perMeal ?? normal.perMeal } } : {}),
  }
}
