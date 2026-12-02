/**
 * BOOK-021 (spec AC-2..AC-4; threat R76, R78, R79): how the deposits release
 * switch reaches the deposit code.
 *
 * - New deposits: every channel (/b, the AI agent, personal agents and their
 *   documents, staff create) decides "deposit or not" from the restaurant's
 *   account (startDeposit / plannedDeposit: no chargeable account = no
 *   deposit, BOOK-014 AC-4). `depositGatedAccounts` is that ONE decision
 *   point: for a restaurant the switch leaves off it reads as "no account",
 *   so each channel takes the booking the pre-deposit way. The stored account
 *   is untouched and comes back when the switch is on again.
 * - Money in flight never reads this reader: the webhook, expiry, refunds,
 *   the sweeps and staff deposit actions use the deposit's own stored account
 *   (R78).
 * - The public deposit routes (/p, the provider webhook) answer only while
 *   the switch is on somewhere or a deposit is not final yet (R78).
 */
import type { DepositActivityReader, MerchantPaymentAccountReader, PaymentLog } from '@/domain/ports/booking-deposit'
import type { BookingTemplateKind } from '@/domain/value-objects/booking-config'

export function depositGatedAccounts(
  accounts: MerchantPaymentAccountReader,
  enabledFor: (restaurantId: string) => boolean
): MerchantPaymentAccountReader {
  return {
    findForRestaurant: async (restaurantId) => (enabledFor(restaurantId) ? accounts.findForRestaurant(restaurantId) : null),
  }
}

export interface DepositSurfaceDeps {
  enabledAnywhere: () => boolean
  activity: DepositActivityReader
  log: PaymentLog
}

/**
 * Whether /p and the provider webhook answer: the switch is on for some
 * restaurant, or some deposit is not final. A failed read keeps them open:
 * a 404 could strand money, an open route only reaches the usual checks.
 */
export async function depositSurfaceOpen(deps: DepositSurfaceDeps): Promise<boolean> {
  if (deps.enabledAnywhere()) return true
  try {
    return await deps.activity.hasNonFinal()
  } catch (err) {
    deps.log('error', 'deposits.activity_read_failed', { error: (err as Error).message })
    return true
  }
}

const DEPOSIT_TEMPLATE_KIND: BookingTemplateKind = 'deposit_request'

/** Settings → Booking for a restaurant the switch leaves off: the message list without the deposit request. */
export function withoutDepositTemplate<T extends Partial<Record<BookingTemplateKind, unknown>>>(byKind: T): T {
  const rest = { ...byKind }
  delete rest[DEPOSIT_TEMPLATE_KIND]
  return rest
}
