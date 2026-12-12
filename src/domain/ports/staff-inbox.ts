import type { SealedText } from '@/domain/inbox/inbox-keyring'
import type { DeliveryStatus } from '@/domain/inbox/delivery-status'
import type { InboxView } from '@/domain/inbox/inbox-views'
import type { AssignOutcome, ClaimOutcome, ClaimRequest } from '@/domain/inbox/assignment'
import type { ConsentState, InboxTemplate } from '@/domain/inbox/staff-send-rules'
import type { StaffSendRecordInput } from '@/domain/ports/inbox'
import type { SendResult } from '@/domain/value-objects/send-result'
import type { StoredMediaInfo } from '@/domain/inbox/inbound-media'

/**
 * INBOX-001 W2: the staff inbox's ports. Every method takes the restaurant id
 * and the adapter filters by it in SQL (threat R1); a foreign id reads as
 * absent (null/false), never as another restaurant's row.
 */
export interface InboxMessageRow {
  id: string
  kind: 'in' | 'out'
  automated: boolean
  messageType: string
  body: SealedText | null
  bodyPurgedAt: string | null
  sentAt: string
  status: DeliveryStatus | null
  statusError: string | null
  authorUserId: string | null
  templateName: string | null
  /** INBOX-003 D5: null when the message carries no photo / voice note. */
  media: StoredMediaInfo | null
}

export type LastMessageRow = Pick<InboxMessageRow, 'kind' | 'automated' | 'messageType' | 'status' | 'templateName' | 'body' | 'bodyPurgedAt' | 'media'>

export interface InboxConversationRow {
  id: string
  phoneE164: string
  contactName: string | null
  unreadCount: number
  lastMessageAt: string
  lastInboundAt: string | null
  resolvedAt: string | null
  handoffAt: string | null
  handoffReason: string | null
  hasFailed: boolean
  memberId: string | null
  memberName: string | null
  last: LastMessageRow | null
  /** INBOX-002 D1: null = unassigned. */
  assignedUserId: string | null
}

export interface InboxConversationRef {
  id: string
  phoneE164: string
  contactName: string | null
  unreadCount: number
  lastInboundAt: string | null
  resolvedAt: string | null
  handoffAt: string | null
  handoffReason: string | null
  memberId: string | null
  memberName: string | null
  memberUnsubscribed: boolean
  /** INBOX-002 D1: null = unassigned. */
  assignedUserId: string | null
}

export interface InboxCursor {
  at: string
  id: string
}

export interface RetryClaim {
  messageId: string
  claimedAt: string
  messageType: string
  body: SealedText | null
  templateName: string | null
  phoneE164: string
}

/** The provider's answer to a staff send or retry, as stored on the message. */
export interface RetryResult {
  status: 'sent' | 'failed'
  providerMessageId: string | null
  statusError: string | null
}

export interface StaffInboxStore {
  /** `viewerUserId` decides the 'mine' view (INBOX-002 AC-5). */
  list(restaurantId: string, view: InboxView, before: InboxCursor | null, limit: number, viewerUserId: string): Promise<InboxConversationRow[]>
  unreadTotal(restaurantId: string): Promise<number>
  findConversation(restaurantId: string, conversationId: string): Promise<InboxConversationRef | null>
  /** Newest first, strictly older than `before` when given. */
  messagesPage(restaurantId: string, conversationId: string, before: InboxCursor | null, limit: number): Promise<InboxMessageRow[]>
  findMessage(restaurantId: string, conversationId: string, messageId: string): Promise<InboxMessageRow | null>
  markRead(restaurantId: string, conversationId: string, upToMessageId: string): Promise<number | null>
  resolve(restaurantId: string, conversationId: string, userId: string): Promise<boolean>
  reopen(restaurantId: string, conversationId: string): Promise<boolean>
  /** W2c F5: called BEFORE the provider call with status 'pending'; null when the conversation is not this restaurant's. */
  recordStaffSend(input: StaffSendRecordInput): Promise<string | null>
  /** W2c F5/F6: the provider's answer for a pending staff message; 'sent' sets handover. False when nothing pending matched. */
  finishStaffSend(restaurantId: string, messageId: string, result: RetryResult): Promise<boolean>
  /** INBOX-002 F4: removes a pending staff message whose send the claim refused. False when nothing pending matched. */
  discardStaffSend(restaurantId: string, messageId: string): Promise<boolean>
  claimRetry(restaurantId: string, conversationId: string, messageId: string): Promise<RetryClaim | null>
  finishRetry(restaurantId: string, messageId: string, claimedAt: string, result: RetryResult): Promise<boolean>
}

export interface InboxTemplateStore {
  find(restaurantId: string, templateId: string): Promise<InboxTemplate | null>
  /** Approved and pending templates, for the panel (pending shown, not sendable). */
  listForPanel(restaurantId: string): Promise<InboxTemplate[]>
}

export interface InboxConsentReader {
  consentFor(restaurantId: string, phoneE164: string, memberUnsubscribed: boolean): Promise<ConsentState>
}

export interface InboxWindowReader {
  /** conversation_windows (the send-time authority, R14): when the open window closes, null when closed. */
  openUntil(restaurantId: string, phoneE164: string): Promise<string | null>
}

export const INBOX_AUDIT_ACTIONS = [
  'inbox.send_text',
  'inbox.send_template',
  'inbox.send_failed',
  'inbox.retry',
  'inbox.resolve',
  'inbox.reopen',
  // INBOX-002 R5: explicit assignment changes, and the claim a first reply makes.
  'inbox.assign',
  'inbox.reassign',
  'inbox.unassign',
  'inbox.claim',
] as const
export type InboxAuditAction = (typeof INBOX_AUDIT_ACTIONS)[number]

/** R11: ids only. */
export interface InboxAuditEntry {
  action: InboxAuditAction
  actorUserId: string
  restaurantId: string
  conversationId: string
  messageId: string | null
  /** INBOX-002 R5: old and new assignee ids on assignment rows (absent on the slice-1 actions). */
  assignment?: { fromUserId: string | null; toUserId: string | null }
}

export interface InboxAudit {
  record(entry: InboxAuditEntry): Promise<void>
}

export interface StaffSendTarget {
  restaurantId: string
  phoneE164: string
  memberId: string | null
}

/** Staff sends: the undecorated provider ports (no automated mirror) plus the whatsapp_messages row. */
export interface StaffWhatsAppSender {
  sendText(target: StaffSendTarget, text: string): Promise<SendResult>
  sendTemplate(target: StaffSendTarget, template: InboxTemplate, values: Readonly<Record<string, string>>): Promise<SendResult>
}

export interface StaffNameLookup {
  namesFor(userIds: readonly string[]): Promise<Map<string, string>>
}

/**
 * INBOX-002 D2 (migration 115): the assignment gates. Every method is scoped
 * by restaurant in SQL (R1); a foreign or unknown conversation is not_found.
 */
export interface InboxAssignmentStore {
  /** Race-safe claim (R3, R4): a send's claim-or-verify, or Assign to me's compare-and-set, under the row lock. */
  claim(restaurantId: string, conversationId: string, request: ClaimRequest): Promise<ClaimOutcome>
  /** Reassign (target id) or unassign (null); the target is checked in the same statement (R2). */
  assign(restaurantId: string, conversationId: string, targetUserId: string | null): Promise<AssignOutcome>
  /** The restaurant's admin and staff user ids (the reassign picker, R2). */
  inboxUserIds(restaurantId: string): Promise<string[]>
}
