import { NextRequest, NextResponse } from 'next/server'
import {
  findCouponByIdForRestaurant,
  updateCouponForRestaurant,
} from '@/infrastructure/supabase/repositories/coupon-repository'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'

type RouteContext = { params: Promise<{ id: string }> }

function couponNotFound() {
  return NextResponse.json({ error: 'Coupon not found' }, { status: 404 })
}

export async function PATCH(_request: NextRequest, context: RouteContext) {
  try {
    const { restaurantId } = await getTenantContext()
    const { id } = await context.params
    const existing = await findCouponByIdForRestaurant(id, restaurantId)
    if (!existing) return couponNotFound()

    const updated = await updateCouponForRestaurant(id, restaurantId, { isActive: !existing.isActive })
    if (!updated) return couponNotFound()
    return NextResponse.json(updated)
  } catch (error) {
    console.error('Coupon toggle API error:', error)
    return NextResponse.json({ error: 'Failed to toggle coupon' }, { status: 500 })
  }
}
