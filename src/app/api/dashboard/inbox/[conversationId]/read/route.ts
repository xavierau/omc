/** INBOX-001 W2 AC-9: POST /api/dashboard/inbox/<conversationId>/read { upToMessageId } — unread after the newest message shown. */
import type { NextRequest } from 'next/server'
import { markInboxConversationRead } from '@/application/inbox/staff-inbox-actions'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { inboxPost, requireUuid } from '../../inbox-http'
import { MarkReadBody } from '../../inbox-schemas'

type Params = { params: Promise<{ conversationId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  return inboxPost(request, 'read', MarkReadBody, async (actor, body) => {
    const conversationId = requireUuid((await params).conversationId)
    const result = await markInboxConversationRead(staffInboxDeps(), actor, conversationId, requireUuid(body.upToMessageId))
    return { status: 200, body: result }
  })
}
