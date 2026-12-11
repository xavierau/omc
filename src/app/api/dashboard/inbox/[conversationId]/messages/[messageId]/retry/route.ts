/** INBOX-001 W2 AC-8: POST /api/dashboard/inbox/<conversationId>/messages/<messageId>/retry {} — once per click (R14). */
import type { NextRequest } from 'next/server'
import { retryStaffMessage } from '@/application/inbox/staff-inbox-actions'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { inboxPost, requireUuid } from '../../../../inbox-http'
import { EmptyBody } from '../../../../inbox-schemas'
import { sendOutcomeResponse } from '../../../../send-status'

type Params = { params: Promise<{ conversationId: string; messageId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  return inboxPost(request, 'retry', EmptyBody, async (actor) => {
    const { conversationId, messageId } = await params
    const outcome = await retryStaffMessage(staffInboxDeps(), actor, requireUuid(conversationId), requireUuid(messageId))
    return sendOutcomeResponse(outcome)
  })
}
