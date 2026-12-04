import { NextRequest, NextResponse } from 'next/server'
import { rotateEats365Key } from '@/application/eats365-crm/connection'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { requireTenantAdmin } from '@/infrastructure/supabase/guards/require-tenant-admin'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'

// EATS-002 AC-3, R1-R4: replace an Eats365 key. Admin only, scoped to the
// caller's restaurant (another restaurant's id is 404). The new key is in this
// response body only (no-store); the old one answers 401 from now on.

type RouteContext = { params: Promise<{ id: string }> }

export async function POST(_request: NextRequest, context: RouteContext) {
  try {
    const ctx = await getTenantContext()
    requireTenantAdmin(ctx)
    const { id } = await context.params
    const data = await rotateEats365Key({ integrationId: id, restaurantId: ctx.restaurantId, actorUserId: ctx.userId })
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    console.error('eats365.rotate_failed', { reason: error instanceof Error ? error.message : 'unknown' })
    return NextResponse.json({ error: 'rotate_failed' }, { status: 500 })
  }
}
