/**
 * BOOK-020 (spec AC-1, UI Feedback States; threat R82, R83): validate an open
 * special date's overrides on a settings save. Each problem is reported under
 * the date's path plus the field (`seatings`, `tableMinutes`, `limits.perSlot`,
 * `limits.perMeal`, `maxPartySize`, `note.zh_hk`, `note.en`,
 * `deposit.<field>`); any error saves nothing. Blank (absent, null or '') =
 * the normal setting. A closed date (no periods) takes no overrides: they are
 * dropped, not stored.
 */
import {
  charLength,
  insidePeriods,
  isBookingTime,
  isOption,
  isPartyMax,
  MAX_SEATINGS_PER_DAY,
  plainNote,
  SPECIAL_NOTE_MAX_CHARS,
  TABLE_MINUTES_OPTIONS,
  type BookingPeriod,
  type SpecialDateDeposit,
  type SpecialDateNote,
  type SpecialDateOverrides,
} from './booking-hours'
import { isGuestLimit, NO_LIMITS, type BookingLimits } from './booking-limits'
import { validateDepositRule } from './deposit-rule'

const OVERRIDE_FIELDS = ['seatings', 'tableMinutes', 'limits', 'maxPartySize', 'note', 'deposit']
const asRecord = (raw: unknown) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null)
const blank = (v: unknown) => v === undefined || v === null || v === ''

export interface OverrideContext {
  periods: BookingPeriod[]
  /** The restaurant's normal limits in the same save (per-slot ≤ per-meal is checked on the date's effective pair). */
  normalLimits: BookingLimits | undefined
  /** `report(field, code)`: field relative to the date ('' = the date itself). */
  report: (field: string, code: string) => void
}

/** Spec AC-2: each seating inside one of the date's periods; sorted, no repeats. */
function parseSeatings(raw: unknown, ctx: OverrideContext): { seatings?: string[] } {
  if (blank(raw)) return {}
  if (!Array.isArray(raw)) return ctx.report('seatings', 'invalid'), {}
  if (raw.length === 0) return {}
  if (raw.length > MAX_SEATINGS_PER_DAY) return ctx.report('seatings', 'too_many'), {}
  if (!raw.every(isBookingTime)) return ctx.report('seatings', 'invalid_time'), {}
  if (!raw.every((t) => insidePeriods(ctx.periods, t))) return ctx.report('seatings', 'outside_periods'), {}
  return { seatings: [...new Set(raw)].sort() }
}

function parseTableMinutes(raw: unknown, ctx: OverrideContext): Pick<SpecialDateOverrides, 'tableMinutes'> {
  if (blank(raw)) return {}
  return isOption(TABLE_MINUTES_OPTIONS, raw) ? { tableMinutes: raw } : (ctx.report('tableMinutes', 'invalid'), {})
}

/** R82: whole 1–999 each; the date's effective per-slot (its own or the normal one) ≤ its effective per-meal. */
function parseLimits(raw: unknown, ctx: OverrideContext): { limits?: BookingLimits } {
  if (blank(raw)) return {}
  const r = asRecord(raw)
  if (!r) return ctx.report('limits', 'invalid'), {}
  const limits: BookingLimits = { ...NO_LIMITS }
  for (const field of ['perSlot', 'perMeal'] as const) {
    const v = r[field]
    if (blank(v)) continue
    if (isGuestLimit(v)) limits[field] = v
    else ctx.report(`limits.${field}`, 'invalid')
  }
  const normal = ctx.normalLimits ?? NO_LIMITS
  const slot = limits.perSlot ?? normal.perSlot
  const meal = limits.perMeal ?? normal.perMeal
  if ((limits.perSlot !== null || limits.perMeal !== null) && slot !== null && meal !== null && slot > meal) {
    ctx.report('limits.perSlot', 'above_meal')
  }
  return limits.perSlot === null && limits.perMeal === null ? {} : { limits }
}

function parseMaxParty(raw: unknown, ctx: OverrideContext): Pick<SpecialDateOverrides, 'maxPartySize'> {
  if (blank(raw)) return {}
  return isPartyMax(raw) ? { maxPartySize: raw } : (ctx.report('maxPartySize', 'invalid_party_size'), {})
}

/** R83: plain text, control characters stripped, at most 500 per language. */
function parseNote(raw: unknown, ctx: OverrideContext): { note?: SpecialDateNote } {
  if (blank(raw)) return {}
  const r = asRecord(raw)
  if (!r) return ctx.report('note', 'invalid'), {}
  const note: SpecialDateNote = { zh_hk: '', en: '' }
  for (const lang of ['zh_hk', 'en'] as const) {
    const v = r[lang]
    if (blank(v)) continue
    if (typeof v !== 'string') {
      ctx.report(`note.${lang}`, 'invalid')
      continue
    }
    note[lang] = plainNote(v)
    if (charLength(note[lang]) > SPECIAL_NOTE_MAX_CHARS) ctx.report(`note.${lang}`, 'too_long')
  }
  return note.zh_hk === '' && note.en === '' ? {} : { note }
}

/** R82: within BOOK-014's limits (validateDepositRule); the refund note stays the restaurant's. */
function parseDeposit(raw: unknown, ctx: OverrideContext): { deposit?: SpecialDateDeposit } {
  if (blank(raw)) return {}
  const r = asRecord(raw)
  if (!r) return ctx.report('deposit', 'invalid'), {}
  const unknown = Object.keys(r).find((k) => !['enabled', 'mode', 'amount', 'fromPartySize'].includes(k))
  if (unknown) return ctx.report('deposit', `unknown_field:${unknown}`), {}
  const parsed = validateDepositRule({ ...r, refundNote: { zh_hk: '', en: '' } })
  if (!parsed.ok) {
    for (const field of parsed.errors) ctx.report(`deposit.${field}`, 'invalid')
    return {}
  }
  const { enabled, mode, amount, fromPartySize } = parsed.rule
  return { deposit: { enabled, mode, amount, fromPartySize } }
}

/** The date's overrides from a settings save; a closed date's are dropped. */
export function parseSpecialDateOverrides(s: Record<string, unknown>, ctx: OverrideContext): SpecialDateOverrides {
  if (ctx.periods.length === 0) return {}
  return {
    ...parseSeatings(s.seatings, ctx),
    ...parseTableMinutes(s.tableMinutes, ctx),
    ...parseLimits(s.limits, ctx),
    ...parseMaxParty(s.maxPartySize, ctx),
    ...parseNote(s.note, ctx),
    ...parseDeposit(s.deposit, ctx),
  }
}

/** The keys a special date may carry besides date, label and periods. */
export const SPECIAL_OVERRIDE_FIELDS: readonly string[] = OVERRIDE_FIELDS
