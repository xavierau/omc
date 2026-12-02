/**
 * BOOK-021 (spec AC-1; threat R76): the deposits release switch, parsed from
 * the operator's `DEPOSITS_ENABLED` value. Fails closed: unset, empty, any
 * unrecognised value, or a list with no valid restaurant id is `off`. `all`
 * must be the whole value. A malformed id in a list is ignored; the caller's
 * `warn` is told once, by variable name only (never the value).
 */

export type DepositsSwitch =
  | { kind: 'off' }
  | { kind: 'all' }
  | { kind: 'list'; restaurantIds: ReadonlySet<string> }

export const DEPOSITS_SWITCH_OFF: DepositsSwitch = { kind: 'off' }

/** The variable's name; the only thing a warning may carry (R76). */
export const DEPOSITS_ENABLED_VAR = 'DEPOSITS_ENABLED'

const RESTAURANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MALFORMED_WARNING = `[Deposits] ${DEPOSITS_ENABLED_VAR} is not off, all (lower case) or a list of restaurant ids; entries that are not restaurant ids are ignored`

export function parseDepositsSwitch(raw: string | undefined, warn: (message: string) => void): DepositsSwitch {
  const value = (raw ?? '').trim()
  if (value === '' || value === 'off') return DEPOSITS_SWITCH_OFF
  if (value === 'all') return { kind: 'all' }
  const entries = value.split(',').map((entry) => entry.trim())
  const ids = entries.filter((entry) => RESTAURANT_ID.test(entry)).map((id) => id.toLowerCase())
  if (ids.length !== entries.length) warn(MALFORMED_WARNING)
  return ids.length === 0 ? DEPOSITS_SWITCH_OFF : { kind: 'list', restaurantIds: new Set(ids) }
}

/** Whether new deposits may be offered for this restaurant. */
export function switchAllows(sw: DepositsSwitch, restaurantId: string): boolean {
  if (sw.kind === 'all') return true
  return sw.kind === 'list' && sw.restaurantIds.has(restaurantId.toLowerCase())
}

/** Whether the switch is on for at least one restaurant. */
export function switchAllowsAny(sw: DepositsSwitch): boolean {
  return sw.kind !== 'off'
}
