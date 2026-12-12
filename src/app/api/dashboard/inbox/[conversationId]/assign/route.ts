/**
 * INBOX-002 W1 AC-1 / AC-2 / AC-4: POST /api/dashboard/inbox/<conversationId>/assign
 *   { userId: "me" | <uuid> | null, expectedAssigneeUserId?: <uuid> | null }
 *   "me" → compare-and-set on the assignee the user saw (W1 r2 F2): unassigned, mine, or still held by
 *          expectedAssigneeUserId → 200 (the last is a take-over); anyone else → 409 assigned_to_other + name.
 *          expectedAssigneeUserId missing = null; not a UUID → 422 invalid_body. Ignored for the other values;
 *   <uuid> → reassign (not an admin|staff user of this restaurant → 422 invalid_assignee);
 *   null → unassign. Foreign or unknown conversation → 404 (R1). Slice-1 guard + inbox switch.
 */
import type { NextRequest } from 'next/server'
import type { AssignTarget } from '@/domain/inbox/assignment'
import { assignInboxConversation } from '@/application/inbox/assign-conversation'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { InboxRequestError } from '@/application/inbox/staff-inbox-types'
import { isValidUUID } from '@/infrastructure/validation/validators'
import { inboxPost, requireUuid } from '../../inbox-http'
import { AssignBody } from '../../inbox-schemas'

type Params = { params: Promise<{ conversationId: string }> }
type Body = { userId: string | null; expectedAssigneeUserId?: string | null }

function expectedOf(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  if (!isValidUUID(value)) throw new InboxRequestError(422, 'invalid_body')
  return value.toLowerCase()
}

function targetOf({ userId, expectedAssigneeUserId }: Body): AssignTarget {
  if (userId === null) return { kind: 'nobody' }
  if (userId === 'me') return { kind: 'me', expectedUserId: expectedOf(expectedAssigneeUserId) }
  if (!isValidUUID(userId)) throw new InboxRequestError(422, 'invalid_assignee')
  return { kind: 'user', userId: userId.toLowerCase() }
}

export async function POST(request: NextRequest, { params }: Params) {
  return inboxPost(request, 'assign', AssignBody, async (actor, body) => {
    const conversationId = requireUuid((await params).conversationId)
    return { status: 200, body: await assignInboxConversation(staffInboxDeps(), actor, conversationId, targetOf(body)) }
  })
}
