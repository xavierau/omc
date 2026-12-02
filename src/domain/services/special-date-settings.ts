/**
 * BOOK-020 (spec AC-1; threat R80): the ONE resolver for the settings that
 * apply on a date. An open special date (特別日子 with periods) may override
 * fixed seatings, dining time, the two limits, the largest party, a guest
 * note and the deposit rule; each blank field is the normal setting. A closed
 * date, a normal day, or a restaurant without an active schedule gets the
 * normal settings.
 *
 * Every per-date read goes through here (or through `hoursOn`, which this
 * builds on for the room rules), so /b, the AI assistant, personal agents and
 * staff cannot disagree on a date's rules. The deposit rule is resolved from
 * the booking's own date on the server; deposit availability (an account that
 * can take charges) is still decided where it always was (`isChargeable`).
 */
import {
  activeSchedule,
  hoursOn,
  seatingsOn,
  specialDateOf,
  type BookingHours,
  type BookingPeriod,
  type SpecialBookingDate,
  type SpecialDateNote,
  type TableMinutes,
} from '@/domain/value-objects/booking-hours'
import { limitsOf, type BookingLimits } from '@/domain/value-objects/booking-limits'
import { DEPOSIT_RULE_OFF, type DepositRule } from '@/domain/value-objects/deposit-rule'
import { periodsOn, windowEnd } from './booking-hours'

/** What the resolver reads from a restaurant's booking config. */
export interface DateSettingsSource {
  bookingHours?: BookingHours | null
  maxPartySize: number
  deposit?: DepositRule
}

export interface DateSettings {
  date: string
  /** The open special date whose overrides apply, or null. */
  special: SpecialBookingDate | null
  /** The active schedule as it applies on the date (`hoursOn`), null when no schedule binds. */
  hours: BookingHours | null
  periods: BookingPeriod[]
  /** Fixed seatings that replace the slot grid, or null. */
  seatings: string[] | null
  tableMinutes: TableMinutes | null
  limits: BookingLimits
  maxPartySize: number
  deposit: DepositRule
  /** The guest note (plain text), or null when the date has none. */
  note: SpecialDateNote | null
}

/** The open special date on `date` under the active schedule, or null. */
function openSpecial(hours: BookingHours | null, date: string): SpecialBookingDate | null {
  const special = hours ? specialDateOf(hours, date) : null
  return special && special.periods.length > 0 ? special : null
}

/** The date's deposit rule: the override's amount terms on the restaurant's rule (its refund note kept). */
function depositOn(base: DepositRule, special: SpecialBookingDate | null): DepositRule {
  const override = special?.deposit
  return override ? { ...base, ...override } : base
}

export function settingsOn(config: DateSettingsSource, date: string): DateSettings {
  const schedule = activeSchedule(config.bookingHours)
  const special = openSpecial(schedule, date)
  const hours = schedule ? hoursOn(schedule, date) : null
  const base = config.deposit ?? DEPOSIT_RULE_OFF
  return {
    date,
    special,
    hours,
    periods: hours ? periodsOn(hours, date) : [],
    seatings: hours ? seatingsOn(hours, date) : null,
    tableMinutes: hours ? hours.tableMinutes : (config.bookingHours?.tableMinutes ?? null),
    limits: limitsOf(hours),
    maxPartySize: special?.maxPartySize ?? config.maxPartySize,
    deposit: depositOn(base, special),
    note: special?.note ?? null,
  }
}

/** R80: the deposit rule for a booking on `date`, resolved on the server from stored config only. */
export const depositRuleOn = (config: DateSettingsSource, date: string): DepositRule => settingsOn(config, date).deposit

/** Spec AC-4: the largest party on `date`. */
export const maxPartySizeOn = (config: DateSettingsSource, date: string): number => settingsOn(config, date).maxPartySize

/**
 * The largest party any date from `from` allows (the normal one or a special
 * date's): a party form or schema bound that never refuses a party a date
 * takes; the per-date check stays the authority. `window`: only dates diners
 * can book now (to the window end); staff book beyond it.
 */
export function widestPartyMax(config: DateSettingsSource, from?: string, opts: { window?: boolean } = {}): number {
  const schedule = activeSchedule(config.bookingHours)
  const last = schedule && opts.window && from ? windowEnd(schedule, from) : null
  const dates = schedule
    ? schedule.special.filter((s) => s.periods.length > 0 && (from === undefined || s.date >= from) && (last === null || s.date <= last))
    : []
  return Math.max(config.maxPartySize, ...dates.map((s) => s.maxPartySize ?? 0))
}

/**
 * Each open special date from `from` on that sets its own deposit rule, with
 * the rule that applies there (the documents personal agents read state them).
 */
export function datedDepositRules(
  config: Pick<DateSettingsSource, 'bookingHours' | 'deposit'>,
  from: string
): Array<{ date: string; rule: DepositRule }> {
  const schedule = activeSchedule(config.bookingHours)
  if (!schedule) return []
  const base = config.deposit ?? DEPOSIT_RULE_OFF
  return schedule.special
    .filter((s) => s.periods.length > 0 && s.deposit && s.date >= from)
    .map((s) => ({ date: s.date, rule: depositOn(base, s) }))
}
