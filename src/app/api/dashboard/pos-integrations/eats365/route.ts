import { NextRequest, NextResponse } from 'next/server'
import { connectEats365 } from '@/application/eats365-crm/connection'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { requireTenantAdmin } from '@/infrastructure/supabase/guards/require-tenant-admin'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'

// EATS-002 AC-1, R1 R2: the ONE route that creates an Eats365 integration.
// Admin only. The key is in this response body and nowhere else (no-store).

const NO_STORE = { 'Cache-Control': 'no-store' }
const MAX_NAME = 100

export async function POST(request: NextRequest) {
  try {
    const ctx = await getTenantContext()
    requireTenantAdmin(ctx)
    const name = parseName(await request.json().catch(() => null))
    if (!name) return NextResponse.json({ error: 'invalid_name' }, { status: 400 })

    const data = await connectEats365({ restaurantId: ctx.restaurantId, name, actorUserId: ctx.userId })
    return NextResponse.json({ data }, { status: 201, headers: NO_STORE })
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    console.error('eats365.connect_failed', { reason: error instanceof Error ? error.message : 'unknown' })
    return NextResponse.json({ error: 'connect_failed' }, { status: 500 })
  }
}

function parseName(body: unknown): string | null {
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>).name : undefined
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  return name.length > 0 && name.length <= MAX_NAME ? name : null
}
