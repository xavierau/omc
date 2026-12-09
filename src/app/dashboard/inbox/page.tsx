'use client'

/** INBOX-001 W2: the staff inbox (sidebar → Inbox; restaurant admins and staff). */
import { Suspense } from 'react'
import { InboxScreen } from '@/components/dashboard/inbox/inbox-screen'

export default function InboxPage() {
  return (
    <Suspense fallback={null}>
      <InboxScreen />
    </Suspense>
  )
}
