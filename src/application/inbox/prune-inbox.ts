import { INBOX_BODY_RETENTION_DAYS, INBOX_CONVERSATION_RETENTION_MONTHS } from '@/domain/inbox/retention-policy'
import type { InboxPruneResult } from '@/domain/ports/inbox'

/**
 * INBOX-001 R12 / AC-13: the daily retention sweep. The SQL function does the
 * work in one transaction; this use case owns the periods (retention-policy).
 */
export type RunInboxPrune = (bodyDays: number, conversationMonths: number) => Promise<InboxPruneResult>

export function pruneInbox(run: RunInboxPrune): Promise<InboxPruneResult> {
  return run(INBOX_BODY_RETENTION_DAYS, INBOX_CONVERSATION_RETENTION_MONTHS)
}
