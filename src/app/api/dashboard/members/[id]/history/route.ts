import { NextRequest, NextResponse } from 'next/server'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { isValidUUID } from '@/infrastructure/validation/validators'
import { MEMBER_HISTORY_DEFAULT_LIMIT, MEMBER_HISTORY_MAX_LIMIT, type HistoryCursor } from '@/domain/entities/member-history'
import { parseCursor } from '@/domain/services/member-history-page'
import { getMemberHistory } from '@/application/member-history/get-member-history'
import { memberHistoryDeps } from '@/application/member-history/member-history-deps'

/**
 * MEM-005: GET /api/dashboard/members/[id]/history?before=<cursor>&limit=50
 * One page of the member's history, newest first. Same access as GET
 * /api/dashboard/members (any role of the selected tenant). The member is
 * resolved by a restaurant-scoped lookup before any source is read: a
 * foreign or unknown id is 404 and reads nothing else.
 */
type Parsed<T> = { ok: true; value: T } | { ok: false }

function parseLimit(raw: string | null): Parsed<number> {
  if (raw === null) return { ok: true, value: MEMBER_HISTORY_DEFAULT_LIMIT }
  if (!/^\d+$/.test(raw) || Number(raw) < 1) return { ok: false }
  return { ok: true, value: Math.min(Number(raw), MEMBER_HISTORY_MAX_LIMIT) }
}

function parseBefore(raw: string | null): Parsed<HistoryCursor | null> {
  if (raw === null) return { ok: true, value: null }
  const cursor = parseCursor(raw)
  return cursor ? { ok: true, value: cursor } : { ok: false }
}

const notFound = () => NextResponse.json({ error: 'Member not found' }, { status: 404 })

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { restaurantId } = await getTenantContext()
    const { id } = await params
    const { searchParams } = request.nextUrl
    const limit = parseLimit(searchParams.get('limit'))
    if (!limit.ok) return NextResponse.json({ error: 'limit must be a positive integer' }, { status: 400 })
    const before = parseBefore(searchParams.get('before'))
    if (!before.ok) return NextResponse.json({ error: 'Invalid cursor' }, { status: 400 })
    if (!isValidUUID(id)) return notFound()

    const page = await getMemberHistory(memberHistoryDeps(), { memberId: id, restaurantId, cursor: before.value, limit: limit.value })
    return page ? NextResponse.json(page) : notFound()
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    console.error('Member history API error:', error)
    return NextResponse.json({ error: 'Failed to load member history' }, { status: 500 })
  }
}
