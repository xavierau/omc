/**
 * INBOX-001 W2 AC-5: GET /api/dashboard/inbox?view=open|awaiting_staff|window_closed|failed|resolved|mine|unassigned&before=<cursor>
 * One page (50) of the restaurant's conversations by last message (R13).
 */
import type { NextRequest } from 'next/server'
import { isInboxView } from '@/domain/inbox/inbox-views'
import { listInbox } from '@/application/inbox/read-inbox'
import { decodeCursor } from '@/application/inbox/inbox-dto'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { InboxRequestError } from '@/application/inbox/staff-inbox-types'
import { inboxGet } from './inbox-http'

export async function GET(request: NextRequest) {
  return inboxGet('list', async (actor) => {
    const params = request.nextUrl.searchParams
    const view = params.get('view') ?? 'open'
    if (!isInboxView(view)) throw new InboxRequestError(422, 'invalid_view')
    const rawCursor = params.get('before')
    const before = decodeCursor(rawCursor)
    if (rawCursor !== null && before === null) throw new InboxRequestError(422, 'invalid_cursor')
    return listInbox(staffInboxDeps(), actor, view, before)
  })
}
