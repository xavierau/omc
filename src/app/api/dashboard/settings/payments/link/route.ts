/**
 * BOOK-016 (spec AC-1, AC-2, AC-5; threat R71, R72): "Link my existing Stripe
 * account". Admin only, same guard as Connect. The restaurant and admin come
 * from the session; the body is never read. A single-use state bound to both
 * is stored server side, and the answer is the provider's approve page.
 *
 * 200 {url} · 409 already_active · 502 provider_unavailable (UI: "Stripe is
 * unavailable right now, try again later") · 401 / 403.
 * BOOK-021 (R79): 404 for a restaurant DEPOSITS_ENABLED leaves off.
 */
import { NextResponse } from 'next/server'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { requireTenantAdmin } from '@/infrastructure/supabase/guards/require-tenant-admin'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { depositsEnabledFor } from '@/infrastructure/config/deposits-switch'
import { linkPaymentAccountDeps } from '@/application/payments/payment-deps'
import { startPaymentLink } from '@/application/payments/link-payment-account'

export const dynamic = 'force-dynamic'

export async function POST() {
  try {
    const ctx = await getTenantContext()
    // BOOK-021 (R79): no payments settings for a restaurant DEPOSITS_ENABLED leaves off.
    if (!depositsEnabledFor(ctx.restaurantId)) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    requireTenantAdmin(ctx)
    const result = await startPaymentLink(linkPaymentAccountDeps(), { userId: ctx.userId, restaurantId: ctx.restaurantId })
    if (result.kind === 'redirect') return NextResponse.json({ url: result.url })
    if (result.kind === 'already_active') return NextResponse.json({ error: 'already_active' }, { status: 409 })
    return NextResponse.json({ error: 'provider_unavailable' }, { status: 502 })
  } catch (error) {
    if (error instanceof AuthError) return NextResponse.json({ error: error.message }, { status: error.statusCode })
    console.error('[Payments] link start failed:', (error as Error).name)
    return NextResponse.json({ error: 'provider_unavailable' }, { status: 502 })
  }
}
