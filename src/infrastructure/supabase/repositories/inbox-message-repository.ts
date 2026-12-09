/**
 * INBOX-001: inbox_messages writers and the retention sweep (migration 109).
 * Atomic writers are the service-role-only SQL functions; every call carries
 * the restaurant id (threat R1/R2). Errors name the operation and the Postgres
 * code only: a PostgREST error's details can echo the failing row (R10).
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { isDeliveryStatus } from '@/domain/inbox/delivery-status'
import type {
  AutomatedRecordInput,
  InboundRecordInput,
  InboundRecordResult,
  InboxPruneResult,
  InboxStatusChange,
  InboxStatusTarget,
  StaffSendRecordInput,
} from '@/domain/ports/inbox'

interface PgError { code?: string }

export function inboxError(operation: string, error: PgError): Error {
  return new Error(`inbox.${operation} failed: ${error.code ?? 'unknown'}`)
}

export async function recordInboxInbound(input: InboundRecordInput): Promise<InboundRecordResult> {
  const { data, error } = await createServerSupabaseClient().rpc('record_inbox_inbound', {
    p_restaurant_id: input.restaurantId,
    p_phone_e164: input.phoneE164,
    p_contact_name: input.contactName,
    p_provider_message_id: input.providerMessageId,
    p_sent_at: input.sentAtIso,
    p_message_type: input.messageType,
    p_body_ciphertext: input.body?.ciphertext ?? null,
    p_body_key_id: input.body?.keyId ?? null,
  })
  const row = Array.isArray(data) ? data[0] : null
  if (error || !row) throw inboxError('record_inbound', error ?? {})
  return { conversationId: row.conversation_id, messageId: row.message_id, duplicate: row.duplicate, handoverActive: row.handoff_active }
}

export async function recordInboxAutomated(input: AutomatedRecordInput): Promise<string | null> {
  const { data, error } = await createServerSupabaseClient().rpc('record_inbox_automated', {
    p_restaurant_id: input.restaurantId,
    p_phone_e164: input.phoneE164,
    p_provider_message_id: input.providerMessageId,
    p_sent_at: input.sentAtIso,
    p_message_type: input.messageType,
    p_body_ciphertext: input.body?.ciphertext ?? null,
    p_body_key_id: input.body?.keyId ?? null,
    p_template_name: input.templateName,
  })
  if (error) throw inboxError('record_automated', error)
  return (data as string | null) ?? null
}

/** W2: a staff send; sets handover. Null when the conversation is not this restaurant's. */
export async function recordInboxStaffSend(input: StaffSendRecordInput): Promise<string | null> {
  const { data, error } = await createServerSupabaseClient().rpc('record_inbox_staff_send', {
    p_restaurant_id: input.restaurantId,
    p_conversation_id: input.conversationId,
    p_author_user_id: input.authorUserId,
    p_sent_at: input.sentAtIso,
    p_provider_message_id: input.providerMessageId,
    p_message_type: input.messageType,
    p_body_ciphertext: input.body?.ciphertext ?? null,
    p_body_key_id: input.body?.keyId ?? null,
    p_template_name: input.templateName,
    p_status: input.status,
    p_status_error: input.statusError,
  })
  if (error) throw inboxError('record_staff_send', error)
  return (data as string | null) ?? null
}

export async function findInboxOutboundStatus(restaurantId: string, providerMessageId: string): Promise<InboxStatusTarget | null> {
  const { data, error } = await createServerSupabaseClient()
    .from('inbox_messages')
    .select('id, status')
    .eq('restaurant_id', restaurantId)
    .eq('provider_message_id', providerMessageId)
    .eq('kind', 'out')
    .maybeSingle()
  if (error) throw inboxError('find_status', error)
  if (!data) return null
  return { id: data.id, status: isDeliveryStatus(data.status) ? data.status : null }
}

/** Compare-and-set: true only when the row still had `expected` (another receipt may have won the race). */
export async function updateInboxOutboundStatus(
  restaurantId: string,
  target: InboxStatusTarget,
  next: InboxStatusChange
): Promise<boolean> {
  const query = createServerSupabaseClient()
    .from('inbox_messages')
    .update({ status: next.status, status_error: next.error })
    .eq('restaurant_id', restaurantId)
    .eq('id', target.id)
  const guarded = target.status === null ? query.is('status', null) : query.eq('status', target.status)
  const { data, error } = await guarded.select('id')
  if (error) throw inboxError('update_status', error)
  return Array.isArray(data) && data.length === 1
}

export async function runInboxPrune(bodyDays: number, conversationMonths: number): Promise<InboxPruneResult> {
  const { data, error } = await createServerSupabaseClient().rpc('run_inbox_prune', {
    p_body_days: bodyDays,
    p_conversation_months: conversationMonths,
  })
  const row = Array.isArray(data) ? data[0] : null
  if (error || !row) throw inboxError('prune', error ?? {})
  return { bodiesPurged: row.bodies_purged, conversationsDeleted: row.conversations_deleted, waMessagesPurged: row.wa_messages_purged }
}
