/** INBOX-001 W2 AC-5: GET /api/dashboard/inbox/unread — the sidebar badge (this restaurant's unread total). */
import { inboxUnreadTotal } from '@/application/inbox/read-inbox'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { inboxGet } from '../inbox-http'

export async function GET() {
  return inboxGet('unread', async (actor) => ({ total: await inboxUnreadTotal(staffInboxDeps(), actor.restaurantId) }))
}
