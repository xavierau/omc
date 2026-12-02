/**
 * BOOK-014 W3 (spec AC-3, AC-4, AC-5): the deposit the /b page shows before
 * the diner submits, or null. A plan only while the stored rule is on and the
 * restaurant's account can take charges (AC-4: otherwise bookings go without
 * one). Read-only and best effort: a failure gives null and the page still
 * works; the submit is what enforces the deposit (startDeposit).
 */
import { isChargeable } from '@/domain/entities/merchant-payment-account'
import type { BookingSettingsReader, BookingTokenStore } from '@/domain/ports/booking'
import type { MerchantPaymentAccountReader } from '@/domain/ports/booking-deposit'
import { depositPlanOf, type DepositPlans } from '@/domain/value-objects/deposit-plan'
import { datedDepositRules } from '@/domain/services/special-date-settings'
import { hongKongToday } from '@/domain/services/booking-submission'

export interface BookingPageDepositDeps {
  tokens: Pick<BookingTokenStore, 'peek'>
  settings: Pick<BookingSettingsReader, 'getConfig'>
  accounts: MerchantPaymentAccountReader
  now: () => Date
}

export async function bookingPageDepositPlan(deps: BookingPageDepositDeps, token: string): Promise<DepositPlans | null> {
  try {
    const now = deps.now()
    const { owner } = await deps.tokens.peek(token, now)
    if (!owner) return null
    const config = await deps.settings.getConfig(owner.restaurantId)
    // BOOK-020 (spec AC-6): each special date with its own rule gets its own plan.
    const dated = datedDepositRules(config, hongKongToday(now))
    if (!config.deposit.enabled && !dated.some((d) => d.rule.enabled)) return null
    const account = await deps.accounts.findForRestaurant(owner.restaurantId)
    if (!isChargeable(account)) return null
    const planOf = (rule: typeof config.deposit) => (rule.enabled ? depositPlanOf(rule, account.currency) : null)
    return { normal: planOf(config.deposit), dates: Object.fromEntries(dated.map((d) => [d.date, planOf(d.rule)])) }
  } catch (err) {
    console.warn('[Payments] booking page deposit plan unavailable:', (err as Error).name)
    return null
  }
}
