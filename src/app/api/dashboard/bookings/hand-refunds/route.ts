/**
 * BOOK-018 (spec AC-1, AC-3, AC-4; threat R67): GET the deposits staff must
 * refund by hand (late payments whose refund failed on a closed card). Same
 * auth as the deposit moves: admin or staff of the session's tenant; the
 * restaurant comes only from the session and filters the query, so another
 * restaurant's deposits are never listed. 200 {deposits}. Each is closed with
 * POST /api/dashboard/bookings/[bookingId]/deposit/refunded-elsewhere.
 */
import { NextResponse } from 'next/server'
import { listHandRefunds } from '@/application/payments/deposit-decisions'
import { handRefundDeps } from '@/application/payments/payment-deps'
import { NO_STORE, failure, staffContext } from '../staff-access'

export async function GET() {
  try {
    const ctx = await staffContext()
    if (ctx instanceof NextResponse) return ctx
    const deposits = await listHandRefunds(handRefundDeps(), { restaurantId: ctx.restaurantId })
    return NextResponse.json({ deposits }, { headers: NO_STORE })
  } catch (error) {
    return failure(error, 'list deposits to refund by hand')
  }
}
