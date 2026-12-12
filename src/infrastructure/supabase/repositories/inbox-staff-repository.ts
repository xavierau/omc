/**
 * INBOX-001 W2: the staff inbox's reads and the retry claim (migrations 109 +
 * 110). Every query carries restaurant_id in its WHERE (threat R1); a foreign
 * id reads as absent. Errors name the operation and the Postgres code only
 * (R10, as inbox-message-repository).
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { isDeliveryStatus } from '@/domain/inbox/delivery-status'
import { storedMediaInfo } from '@/domain/inbox/inbound-media'
import type { SealedText } from '@/domain/inbox/inbox-keyring'
import type { InboxView } from '@/domain/inbox/inbox-views'
import type {
  InboxConversationRef,
  InboxConversationRow,
  InboxCursor,
  InboxMessageRow,
  RetryClaim,
  RetryResult,
  StaffInboxStore,
} from '@/domain/ports/staff-inbox'
import { finishInboxStaffSend, inboxError, recordInboxStaffSend } from './inbox-message-repository'
import { markInboxRead, reopenInboxConversation, resolveInboxConversation } from './inbox-conversation-repository'

/** The columns a thread reads (no plaintext column exists, R3). */
export const INBOX_MESSAGE_COLUMNS =
  'id, kind, automated, message_type, body_ciphertext, body_key_id, body_purged_at, sent_at, status, status_error, author_user_id, template_name, media_kind, media_status, media_mime, media_bytes'

type Row = Record<string, unknown>

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

function sealed(ciphertext: unknown, keyId: unknown): SealedText | null {
  return typeof ciphertext === 'string' && typeof keyId === 'string' ? { ciphertext, keyId } : null
}

export function toMessageRow(r: Row): InboxMessageRow {
  return {
    id: r.id as string,
    kind: r.kind === 'in' ? 'in' : 'out',
    automated: r.automated === true,
    messageType: r.message_type as string,
    body: sealed(r.body_ciphertext, r.body_key_id),
    bodyPurgedAt: str(r.body_purged_at),
    sentAt: r.sent_at as string,
    status: isDeliveryStatus(r.status) ? r.status : null,
    statusError: str(r.status_error),
    authorUserId: str(r.author_user_id),
    templateName: str(r.template_name),
    media: storedMediaInfo(r.media_kind, r.media_status, r.media_mime, r.media_bytes),
  }
}

export function toConversationRow(r: Row): InboxConversationRow {
  return {
    id: r.id as string,
    phoneE164: r.phone_e164 as string,
    contactName: str(r.contact_name),
    unreadCount: Number(r.unread_count ?? 0),
    lastMessageAt: r.last_message_at as string,
    lastInboundAt: str(r.last_inbound_at),
    resolvedAt: str(r.resolved_at),
    handoffAt: str(r.handoff_at),
    handoffReason: str(r.handoff_reason),
    hasFailed: r.has_failed === true,
    memberId: str(r.member_id),
    memberName: str(r.member_name),
    assignedUserId: str(r.assigned_user_id),
    last: r.last_kind
      ? {
          kind: r.last_kind === 'in' ? 'in' : 'out',
          automated: r.last_automated === true,
          messageType: r.last_message_type as string,
          status: isDeliveryStatus(r.last_status) ? r.last_status : null,
          templateName: str(r.last_template_name),
          body: sealed(r.last_body_ciphertext, r.last_body_key_id),
          bodyPurgedAt: str(r.last_body_purged_at),
          media: storedMediaInfo(r.last_media_kind, r.last_media_status, r.last_media_mime, r.last_media_bytes),
        }
      : null,
  }
}

async function list(restaurantId: string, view: InboxView, before: InboxCursor | null, limit: number, viewerUserId: string): Promise<InboxConversationRow[]> {
  const { data, error } = await createServerSupabaseClient().rpc('list_inbox_conversations', {
    p_restaurant_id: restaurantId,
    p_view: view,
    p_before_at: before?.at ?? null,
    p_before_id: before?.id ?? null,
    p_limit: limit,
    p_actor_user_id: viewerUserId,
  })
  if (error) throw inboxError('list', error)
  return (Array.isArray(data) ? data : []).map((r) => toConversationRow(r as Row))
}

async function unreadTotal(restaurantId: string): Promise<number> {
  const { data, error } = await createServerSupabaseClient().rpc('inbox_unread_total', { p_restaurant_id: restaurantId })
  if (error) throw inboxError('unread_total', error)
  return typeof data === 'number' ? data : 0
}

async function memberFor(restaurantId: string, phoneE164: string) {
  const { data, error } = await createServerSupabaseClient()
    .from('members')
    .select('id, name, status')
    .eq('restaurant_id', restaurantId)
    .eq('phone', phoneE164)
    .maybeSingle()
  if (error) throw inboxError('member_lookup', error)
  return data as { id: string; name: string | null; status: string } | null
}

async function findConversation(restaurantId: string, conversationId: string): Promise<InboxConversationRef | null> {
  const { data, error } = await createServerSupabaseClient()
    .from('inbox_conversations')
    .select('id, phone_e164, contact_name, unread_count, last_inbound_at, resolved_at, handoff_at, handoff_reason, assigned_user_id')
    .eq('restaurant_id', restaurantId)
    .eq('id', conversationId)
    .maybeSingle()
  if (error) throw inboxError('find_conversation', error)
  if (!data) return null
  const member = await memberFor(restaurantId, data.phone_e164)
  return {
    id: data.id,
    phoneE164: data.phone_e164,
    contactName: data.contact_name,
    unreadCount: data.unread_count,
    lastInboundAt: data.last_inbound_at,
    resolvedAt: data.resolved_at,
    handoffAt: data.handoff_at,
    handoffReason: data.handoff_reason,
    memberId: member?.id ?? null,
    memberName: member?.name ?? null,
    memberUnsubscribed: member?.status === 'unsubscribed',
    assignedUserId: data.assigned_user_id ?? null,
  }
}

async function messagesPage(restaurantId: string, conversationId: string, before: InboxCursor | null, limit: number): Promise<InboxMessageRow[]> {
  let query = createServerSupabaseClient()
    .from('inbox_messages')
    .select(INBOX_MESSAGE_COLUMNS)
    .eq('restaurant_id', restaurantId)
    .eq('conversation_id', conversationId)
  // The cursor is regex-validated (inbox-dto decodeCursor); quoted because a timestamp holds reserved characters.
  if (before) query = query.or(`sent_at.lt."${before.at}",and(sent_at.eq."${before.at}",id.lt.${before.id})`)
  const { data, error } = await query.order('sent_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  if (error) throw inboxError('messages_page', error)
  return (data ?? []).map((r) => toMessageRow(r as Row))
}

async function findMessage(restaurantId: string, conversationId: string, messageId: string): Promise<InboxMessageRow | null> {
  const { data, error } = await createServerSupabaseClient()
    .from('inbox_messages')
    .select(INBOX_MESSAGE_COLUMNS)
    .eq('restaurant_id', restaurantId)
    .eq('conversation_id', conversationId)
    .eq('id', messageId)
    .maybeSingle()
  if (error) throw inboxError('find_message', error)
  return data ? toMessageRow(data as Row) : null
}

async function claimRetry(restaurantId: string, conversationId: string, messageId: string): Promise<RetryClaim | null> {
  const { data, error } = await createServerSupabaseClient().rpc('claim_inbox_retry', {
    p_restaurant_id: restaurantId,
    p_conversation_id: conversationId,
    p_message_id: messageId,
  })
  if (error) throw inboxError('claim_retry', error)
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined
  if (!row) return null
  return {
    messageId: row.message_id as string,
    claimedAt: row.claimed_at as string,
    messageType: row.message_type as string,
    body: sealed(row.body_ciphertext, row.body_key_id),
    templateName: str(row.template_name),
    phoneE164: row.phone_e164 as string,
  }
}

async function finishRetry(restaurantId: string, messageId: string, claimedAt: string, result: RetryResult): Promise<boolean> {
  const { data, error } = await createServerSupabaseClient().rpc('finish_inbox_retry', {
    p_restaurant_id: restaurantId,
    p_message_id: messageId,
    p_claimed_at: claimedAt,
    p_status: result.status,
    p_provider_message_id: result.providerMessageId,
    p_status_error: result.statusError,
  })
  if (error) throw inboxError('finish_retry', error)
  return data === true
}

/** INBOX-002 F4 (115 discard_inbox_staff_send): removes a pending staff message the claim refused. */
async function discardStaffSend(restaurantId: string, messageId: string): Promise<boolean> {
  const { data, error } = await createServerSupabaseClient().rpc('discard_inbox_staff_send', {
    p_restaurant_id: restaurantId,
    p_message_id: messageId,
  })
  if (error) throw inboxError('discard_staff_send', error)
  return data === true
}

export const staffInboxStore: StaffInboxStore = {
  list,
  unreadTotal,
  findConversation,
  messagesPage,
  findMessage,
  markRead: markInboxRead,
  resolve: resolveInboxConversation,
  reopen: reopenInboxConversation,
  recordStaffSend: recordInboxStaffSend,
  finishStaffSend: finishInboxStaffSend,
  discardStaffSend,
  claimRetry,
  finishRetry,
}
