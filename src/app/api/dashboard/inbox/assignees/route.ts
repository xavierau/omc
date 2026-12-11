/**
 * INBOX-002 W1 R2: GET /api/dashboard/inbox/assignees → [{ userId, displayName }]
 * The current restaurant's admin and staff users for the reassign picker; no email, no other restaurant.
 */
import { listInboxAssignees } from '@/application/inbox/assign-conversation'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { inboxGet } from '../inbox-http'

export async function GET() {
  return inboxGet('assignees', (actor) => listInboxAssignees(staffInboxDeps(), actor.restaurantId))
}
