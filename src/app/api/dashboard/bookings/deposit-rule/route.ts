/**
 * BOOK-014 W4 (spec AC-11): what the staff booking form needs to show
 * "Require deposit HK$X": the restaurant's deposit rule and currency, only
 * while the account can take charges (spec AC-4: otherwise no option). The
 * server recomputes the amount at create (R53); this is display only.
 * Admin or staff of the session's tenant. 200 {deposit: {mode, amount,
 * fromPartySize, currency} | null}.
 * BOOK-020: `?date=YYYY-MM-DD` gives that date's rule (settingsOn); absent or
 * malformed = the normal rule.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { depositRuleOn } from '@/domain/services/special-date-settings'
import { isCalendarDate } from '@/domain/value-objects/booking-hours'
import { bookingSettingsReader } from '@/infrastructure/supabase/repositories/booking-config-repository'
import { depositChannelPorts } from '@/application/payments/payment-deps'
import { isChargeable } from '@/domain/entities/merchant-payment-account'
import { NO_STORE, failure, staffContext } from '../staff-access'

export async function GET(request: NextRequest) {
  try {
    const ctx = await staffContext()
    if (ctx instanceof NextResponse) return ctx
    const [config, account] = await Promise.all([
      bookingSettingsReader.getConfig(ctx.restaurantId),
      depositChannelPorts.accounts.findForRestaurant(ctx.restaurantId),
    ])
    const date = request.nextUrl.searchParams.get('date')
    const rule = isCalendarDate(date) ? depositRuleOn(config, date) : config.deposit
    const deposit =
      rule.enabled && isChargeable(account)
        ? { mode: rule.mode, amount: rule.amount, fromPartySize: rule.fromPartySize, currency: account.currency }
        : null
    return NextResponse.json({ deposit }, { headers: NO_STORE })
  } catch (error) {
    return failure(error, 'read deposit rule')
  }
}
