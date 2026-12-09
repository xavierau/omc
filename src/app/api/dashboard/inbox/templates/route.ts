/** INBOX-001 W2 AC-7: GET /api/dashboard/inbox/templates — the template panel (approved sendable, pending shown). */
import { listInboxTemplates } from '@/application/inbox/read-inbox'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { inboxGet } from '../inbox-http'

export async function GET() {
  return inboxGet('templates', async (actor) => ({ templates: await listInboxTemplates(staffInboxDeps(), actor.restaurantId) }))
}
