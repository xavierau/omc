/** INBOX-001 W2 AC-9 / F2: POST /api/dashboard/inbox/<conversationId>/resolve {} — ends handover; read-only until reopened. */
import type { NextRequest } from 'next/server'
import { resolveInboxConversationAction } from '@/application/inbox/staff-inbox-actions'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { inboxPost, requireUuid } from '../../inbox-http'
import { EmptyBody } from '../../inbox-schemas'

type Params = { params: Promise<{ conversationId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  return inboxPost(request, 'resolve', EmptyBody, async (actor) => {
    const conversationId = requireUuid((await params).conversationId)
    return { status: 200, body: await resolveInboxConversationAction(staffInboxDeps(), actor, conversationId) }
  })
}
