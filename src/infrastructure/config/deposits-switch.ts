/**
 * BOOK-021 (spec AC-1; threat R76, R77): which restaurants get deposits, from
 * the server-only env `DEPOSITS_ENABLED` (`off` | `all` | comma-separated
 * restaurant ids). Read and parsed ONCE, when this module loads: a change
 * takes effect after a restart, never mid-process. Never a NEXT_PUBLIC_
 * variable, and no client component imports this module, so the pilot list
 * never reaches a browser bundle (R77).
 */
import { parseDepositsSwitch, switchAllows, switchAllowsAny } from '@/domain/value-objects/deposits-switch'

const SWITCH = parseDepositsSwitch(process.env.DEPOSITS_ENABLED, (message) => console.warn(message))

/** New deposits may be offered for this restaurant (every channel, the settings blocks). */
export function depositsEnabledFor(restaurantId: string): boolean {
  return switchAllows(SWITCH, restaurantId)
}

/** The switch is on for at least one restaurant. */
export function depositsEnabledAnywhere(): boolean {
  return switchAllowsAny(SWITCH)
}
