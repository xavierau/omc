/**
 * INBOX-001 F6 / AC-5: the staff inbox's views and a conversation row's chips.
 * Views are filtered in SQL (list_inbox_conversations, migration 110); the
 * chips are derived here from the denormalised conversation row, so the list
 * never scans messages (R13).
 */
import { replyWindow, type WindowState } from './reply-window'

export const INBOX_VIEWS = ['open', 'awaiting_staff', 'window_closed', 'failed', 'resolved'] as const
/** INBOX-002 AC-5: open conversations assigned to the viewer / to nobody (filtered in SQL, migration 115). */
export const INBOX_ASSIGNMENT_VIEWS = ['mine', 'unassigned'] as const
export type InboxView = (typeof INBOX_VIEWS)[number] | (typeof INBOX_ASSIGNMENT_VIEWS)[number]

export function isInboxView(value: unknown): value is InboxView {
  return typeof value === 'string' && ([...INBOX_VIEWS, ...INBOX_ASSIGNMENT_VIEWS] as readonly string[]).includes(value)
}

export interface ChipSource {
  unreadCount: number
  lastInboundAt: string | null
  handoffAt: string | null
  resolvedAt: string | null
  hasFailed: boolean
  memberId: string | null
}

export interface ConversationChips {
  readonly unread: number
  readonly awaitingStaff: boolean
  readonly window: WindowState
  readonly failed: boolean
  readonly notMember: boolean
  readonly resolved: boolean
}

export function conversationChips(row: ChipSource, now: Date): ConversationChips {
  return {
    unread: row.unreadCount,
    awaitingStaff: row.handoffAt !== null && row.resolvedAt === null,
    window: replyWindow(row.lastInboundAt, now).state,
    failed: row.hasFailed,
    notMember: row.memberId === null,
    resolved: row.resolvedAt !== null,
  }
}
