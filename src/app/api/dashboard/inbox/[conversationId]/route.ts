/**
 * INBOX-001 W2 AC-6: GET /api/dashboard/inbox/<conversationId>?before=<cursor>
 * The thread's latest 50 messages, then older pages (R13). Foreign or unknown id → 404 (R1).
 */
import type { NextRequest } from 'next/server'
import { getInboxThread } from '@/application/inbox/read-inbox'
import { decodeCursor } from '@/application/inbox/inbox-dto'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { InboxRequestError } from '@/application/inbox/staff-inbox-types'
import { inboxGet, requireUuid } from '../inbox-http'

type Params = { params: Promise<{ conversationId: string }> }

export async function GET(request: NextRequest, { params }: Params) {
  return inboxGet('thread', async (actor) => {
    const conversationId = requireUuid((await params).conversationId)
    const rawCursor = request.nextUrl.searchParams.get('before')
    const before = decodeCursor(rawCursor)
    if (rawCursor !== null && before === null) throw new InboxRequestError(422, 'invalid_cursor')
    return getInboxThread(staffInboxDeps(), actor.restaurantId, conversationId, before)
  })
}
