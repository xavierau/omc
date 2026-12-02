/**
 * BOOK-022 (spec AC-1, AC-3): PATCH = set, change or clear the booking's
 * staff-only Table, body `{ table: string | null, confirmClash?: true }`.
 * Same guard as the staff edit (admin/staff, R1; restaurant from the
 * session, R2). Answers: 200 {saved: true, booking}; 200 {saved: false, clashes}
 * (a clash is a warning, not an error: nothing saved; resend with confirmClash
 * to save anyway); 400 {error: 'invalid', fields: {table: 'invalid' |
 * 'too_long'}}; 404; 409 {error: 'booking_off'}.
 */
import { NextRequest, NextResponse } from 'next/server'
import { setBookingTable, type SetBookingTableResult } from '@/application/booking/set-booking-table'
import { setBookingTableDeps } from '@/application/booking/booking-deps'
import { failure, NO_STORE, staffContext } from '../../staff-access'
import { readJson } from '../../staff-response'

function respond(result: SetBookingTableResult): NextResponse {
  if (result.ok) return NextResponse.json({ saved: true, booking: result.booking }, { headers: NO_STORE })
  switch (result.reason) {
    case 'invalid':
      return NextResponse.json({ error: 'invalid', fields: { table: result.error } }, { status: 400, headers: NO_STORE })
    case 'not_found':
      return NextResponse.json({ error: 'not_found' }, { status: 404, headers: NO_STORE })
    case 'clash':
      return NextResponse.json({ saved: false, clashes: result.clashes }, { headers: NO_STORE })
    default:
      return NextResponse.json({ error: result.reason }, { status: 409, headers: NO_STORE })
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await staffContext()
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    const body = await readJson(request)
    return respond(await setBookingTable(setBookingTableDeps(), { restaurantId: ctx.restaurantId, bookingId: id, body }))
  } catch (error) {
    return failure(error, 'update table')
  }
}
