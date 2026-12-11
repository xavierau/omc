/** INBOX-001 W2 AC-7: POST /api/dashboard/inbox/<conversationId>/messages { text } — a staff text reply inside the window. */
import type { NextRequest } from 'next/server'
import { sendStaffText } from '@/application/inbox/send-staff-message'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { inboxPost, requireUuid } from '../../inbox-http'
import { SendTextBody } from '../../inbox-schemas'
import { sendOutcomeResponse } from '../../send-status'

type Params = { params: Promise<{ conversationId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  return inboxPost(request, 'send_text', SendTextBody, async (actor, body) => {
    const conversationId = requireUuid((await params).conversationId)
    return sendOutcomeResponse(await sendStaffText(staffInboxDeps(), actor, conversationId, body.text))
  })
}
