/**
 * INBOX-001 W2: the staff inbox (sidebar → Inbox; restaurant admins and staff).
 * W2d (spec O7): a restaurant whose inbox is switched off (or whose switch
 * cannot be read) has no inbox page: 404. Without a tenant session the screen
 * renders as before and its API calls answer 401/403.
 */
import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { isInboxEnabled } from '@/application/inbox/inbox-deps'
import { InboxScreen } from '@/components/dashboard/inbox/inbox-screen'

export const dynamic = 'force-dynamic'

async function inboxSwitchedOff(): Promise<boolean> {
  const ctx = await getTenantContext().catch(() => null)
  return ctx !== null && !(await isInboxEnabled(ctx.restaurantId))
}

export default async function InboxPage() {
  if (await inboxSwitchedOff()) notFound()
  return (
    <Suspense fallback={null}>
      <InboxScreen />
    </Suspense>
  )
}
