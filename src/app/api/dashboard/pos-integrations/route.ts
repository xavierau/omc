import { NextRequest, NextResponse } from 'next/server'
import { createIntegration, listIntegrations } from '@/application/configure-pos-integration'
import { toPublicIntegration } from '@/application/dtos/public-integration'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'

export async function GET() {
  try {
    const { restaurantId } = await getTenantContext()
    const integrations = await listIntegrations(restaurantId)
    return NextResponse.json({ data: integrations.map(toPublicIntegration) })
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    console.error('POS integrations list error:', error)
    return NextResponse.json({ error: 'Failed to load integrations' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { restaurantId } = await getTenantContext()
    const body = await request.json()

    if (!body.name) {
      return NextResponse.json({ error: 'name is required' }, { status: 400 })
    }
    // EATS-002 R1: an Eats365 integration and its key come only from the
    // admin route POST /api/dashboard/pos-integrations/eats365.
    if (body.provider === 'eats365') {
      return NextResponse.json({ error: 'provider_not_allowed' }, { status: 400 })
    }
    if (body.credentials !== undefined) {
      return NextResponse.json({ error: 'credentials_not_allowed' }, { status: 400 })
    }

    const result = await createIntegration({
      restaurantId,
      provider: body.provider,
      name: body.name,
      fieldMapping: body.fieldMapping,
    })

    return NextResponse.json({ data: result }, { status: 201 })
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    console.error('POS integration create error:', error)
    return NextResponse.json({ error: 'Failed to create integration' }, { status: 500 })
  }
}
