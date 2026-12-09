import { NextRequest, NextResponse } from 'next/server'
import { setEats365Status } from '@/application/eats365-crm/connection'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { requireTenantAdmin } from '@/infrastructure/supabase/guards/require-tenant-admin'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'

// EATS-002 AC-4, R1 R3 R4: switch an Eats365 integration on/off. Admin only,
// scoped to the caller's restaurant. Off = P1 POS calls answer 401.
// r2 (review M1): another request changed it first -> 409, nothing written.

type RouteContext = { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const ctx = await getTenantContext()
    requireTenantAdmin(ctx)
    const body = await request.json().catch(() => null)
    const status = body && typeof body === 'object' ? (body as Record<string, unknown>).status : undefined
    if (status !== 'active' && status !== 'inactive') {
      return NextResponse.json({ error: 'invalid_status' }, { status: 400 })
    }
    const { id } = await context.params
    const result = await setEats365Status({ integrationId: id, restaurantId: ctx.restaurantId, actorUserId: ctx.userId, status })
    if (!result.ok) {
      return result.reason === 'conflict'
        ? NextResponse.json({ error: 'conflict' }, { status: 409 })
        : NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    return NextResponse.json({ data: { status: result.status } })
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    console.error('eats365.status_failed', { reason: error instanceof Error ? error.message : 'unknown' })
    return NextResponse.json({ error: 'status_failed' }, { status: 500 })
  }
}
