/**
 * BOOK-016 (spec AC-2, AC-3, AC-5; threat R71-R75): where Stripe sends the
 * admin back after "Link my existing Stripe account". The query is attacker
 * controllable: only `state`, `code` and `error` are read, never a restaurant
 * or account id. Admin only; the state must belong to this admin and the
 * session restaurant (completePaymentLink). The answer is always a redirect to
 * Settings → Booking with an outcome marker, and never echoes the code.
 *
 * 303 → /dashboard/setup/bookings?payments=<outcome> · 401 / 403.
 * BOOK-021 (R79): 404 for a restaurant DEPOSITS_ENABLED leaves off.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { requireTenantAdmin } from '@/infrastructure/supabase/guards/require-tenant-admin'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { depositsEnabledFor } from '@/infrastructure/config/deposits-switch'
import { linkPaymentAccountDeps } from '@/application/payments/payment-deps'
import { completePaymentLink, linkLandingPath, type PaymentLinkOutcome } from '@/application/payments/link-payment-account'
import { appBaseUrl } from '@/infrastructure/config/app-url'

export const dynamic = 'force-dynamic'

const MAX_PARAM = 512

function param(request: NextRequest, name: string): string | null {
  const value = request.nextUrl.searchParams.get(name)
  return value && value.length <= MAX_PARAM ? value : null
}

/** Back to Settings → Booking on the public app URL (never a host taken from the request, unless it is unset). */
function landing(request: NextRequest, outcome: PaymentLinkOutcome) {
  const configured = appBaseUrl().trim()
  const base = /^https?:\/\/[^\s/]+/.test(configured) ? configured : request.nextUrl.origin
  const response = NextResponse.redirect(new URL(linkLandingPath(outcome), base), 303)
  response.headers.set('Cache-Control', 'no-store')
  response.headers.set('Referrer-Policy', 'no-referrer')
  return response
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantContext()
    // BOOK-021 (R79): no payments settings for a restaurant DEPOSITS_ENABLED leaves off.
    if (!depositsEnabledFor(ctx.restaurantId)) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    requireTenantAdmin(ctx)
    const { outcome } = await completePaymentLink(linkPaymentAccountDeps(), {
      userId: ctx.userId,
      restaurantId: ctx.restaurantId,
      state: param(request, 'state'),
      code: param(request, 'code'),
      error: param(request, 'error'),
    })
    return landing(request, outcome)
  } catch (error) {
    if (error instanceof AuthError) return NextResponse.json({ error: error.message }, { status: error.statusCode })
    console.error('[Payments] link return failed:', (error as Error).name)
    return landing(request, 'link_failed')
  }
}
