import type { SealedText } from '@/domain/inbox/inbox-keyring'
import type { DeliveryStatus } from '@/domain/inbox/delivery-status'
import type { InboxView } from '@/domain/inbox/inbox-views'
import type { ConsentState, InboxTemplate } from '@/domain/inbox/staff-send-rules'
import type { StaffSendRecordInput } from '@/domain/ports/inbox'
import type { SendResult } from '@/domain/value-objects/send-result'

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
}

export type LastMessageRow = Pick<InboxMessageRow, 'kind' | 'automated' | 'messageType' | 'status' | 'templateName' | 'body' | 'bodyPurgedAt'>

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
  list(restaurantId: string, view: InboxView, before: InboxCursor | null, limit: number): Promise<InboxConversationRow[]>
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
] as const
export type InboxAuditAction = (typeof INBOX_AUDIT_ACTIONS)[number]

/** R11: ids only. */
export interface InboxAuditEntry {
  action: InboxAuditAction
  actorUserId: string
  restaurantId: string
  conversationId: string
  messageId: string | null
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
