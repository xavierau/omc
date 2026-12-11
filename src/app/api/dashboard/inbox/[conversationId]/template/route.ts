/** INBOX-001 W2 AC-7: POST /api/dashboard/inbox/<conversationId>/template { templateId, variables } — an approved template (R7, R15). */
import type { NextRequest } from 'next/server'
import { sendStaffTemplate } from '@/application/inbox/send-staff-message'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { inboxPost, requireUuid } from '../../inbox-http'
import { SendTemplateBody } from '../../inbox-schemas'
import { sendOutcomeResponse } from '../../send-status'

type Params = { params: Promise<{ conversationId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  return inboxPost(request, 'send_template', SendTemplateBody, async (actor, body) => {
    const conversationId = requireUuid((await params).conversationId)
    const templateId = requireUuid(body.templateId)
    return sendOutcomeResponse(await sendStaffTemplate(staffInboxDeps(), actor, conversationId, { templateId, variables: body.variables }))
  })
}
