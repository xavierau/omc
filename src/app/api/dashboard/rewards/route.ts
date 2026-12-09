import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { createReward, mapRowToReward, updateReward } from '@/infrastructure/supabase/repositories/reward-repository'
import { Reward } from '@/domain/entities/reward'
import { parsePosTermsInput } from '@/application/eats365-crm/pos-terms'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'

const DISCOUNT_TYPES = ['percentage', 'fixed_amount'] as const
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function handleError(error: unknown, context: string) {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode })
  }
  console.error(`${context}:`, error)
  return NextResponse.json({ error: context }, { status: 500 })
}

export async function GET() {
  try {
    const { restaurantId } = await getTenantContext()
    const supabase = createServerSupabaseClient()
    const { data, error } = await supabase
      .from('rewards').select('*').eq('restaurant_id', restaurantId)
      .order('sort_order', { ascending: true })
    if (error) throw error
    return NextResponse.json({ rewards: (data ?? []).map(mapRowToReward) })
  } catch (error) {
    return handleError(error, 'Failed to load rewards')
  }
}

function validateRewardBody(body: Record<string, unknown>): string | null {
  if (!body.name || typeof body.name !== 'string') return 'name is required'
  if (typeof body.pointsCost !== 'number' || body.pointsCost <= 0) return 'pointsCost must be a positive number'
  if (!DISCOUNT_TYPES.includes(body.discountType as typeof DISCOUNT_TYPES[number])) {
    return `discountType must be one of: ${DISCOUNT_TYPES.join(', ')}`
  }
  if (typeof body.discountValue !== 'number' || body.discountValue <= 0) return 'discountValue must be a positive number'
  if (body.couponExpiryDays !== undefined && (typeof body.couponExpiryDays !== 'number' || body.couponExpiryDays < 1 || !Number.isInteger(body.couponExpiryDays))) {
    return 'couponExpiryDays must be a positive integer'
  }
  if (body.sortOrder !== undefined && (typeof body.sortOrder !== 'number' || !Number.isInteger(body.sortOrder))) {
    return 'sortOrder must be an integer'
  }
  return null
}

export async function POST(request: NextRequest) {
  try {
    const { restaurantId } = await getTenantContext()
    const body = await request.json()
    const err = validateRewardBody(body)
    if (err) return NextResponse.json({ error: err }, { status: 400 })
    // EATS-003 R2: till terms are validated before anything is written.
    const posTerms = body.posTerms === undefined ? null : parsePosTermsInput(body.posTerms)
    if (posTerms && !posTerms.ok) return NextResponse.json({ error: posTerms.message }, { status: 400 })

    const reward = await createReward({
      restaurantId, name: body.name, pointsCost: body.pointsCost,
      discountType: body.discountType, discountValue: body.discountValue,
      couponExpiryDays: body.couponExpiryDays, sortOrder: body.sortOrder,
      ...(posTerms ? { posTerms: posTerms.terms } : {}),
    })
    return NextResponse.json(reward, { status: 201 })
  } catch (error) {
    return handleError(error, 'Failed to create reward')
  }
}

function rewardNotFound() {
  return NextResponse.json({ error: 'Reward not found' }, { status: 404 })
}

export async function PUT(request: NextRequest) {
  try {
    const { restaurantId } = await getTenantContext()
    const body = await request.json()
    if (!body.id || typeof body.id !== 'string') {
      return NextResponse.json({ error: 'id is required' }, { status: 400 })
    }
    if (!UUID_REGEX.test(body.id)) return rewardNotFound()

    const changes: Partial<Omit<Reward, 'id' | 'restaurantId'>> = {}
    const fields = ['name', 'pointsCost', 'discountType', 'discountValue', 'couponExpiryDays', 'sortOrder', 'isActive'] as const
    for (const f of fields) {
      if (body[f] !== undefined) (changes as Record<string, unknown>)[f] = body[f]
    }
    if (body.posTerms !== undefined) {
      const posTerms = parsePosTermsInput(body.posTerms)
      if (!posTerms.ok) return NextResponse.json({ error: posTerms.message }, { status: 400 })
      changes.posTerms = posTerms.terms
    }

    const reward = await updateReward(body.id, restaurantId, changes)
    if (!reward) return rewardNotFound()
    return NextResponse.json(reward)
  } catch (error) {
    return handleError(error, 'Failed to update reward')
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { restaurantId } = await getTenantContext()
    const body = await request.json()
    if (!body.id || typeof body.id !== 'string') {
      return NextResponse.json({ error: 'id is required' }, { status: 400 })
    }
    if (!UUID_REGEX.test(body.id)) return rewardNotFound()
    const reward = await updateReward(body.id, restaurantId, { isActive: false })
    if (!reward) return rewardNotFound()
    return NextResponse.json({ success: true })
  } catch (error) {
    return handleError(error, 'Failed to delete reward')
  }
}
