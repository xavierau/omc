/**
 * INBOX-001: inbox_conversations — handover, resolve/reopen, mark read, and
 * the phone_number_id → restaurant lookup the send mirror needs. Every query
 * is scoped by restaurant_id in SQL (threat R1/R2).
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import type { DinerHandoverReason, HandoverReason } from '@/domain/inbox/handover'
import type { InboxHandoverStore } from '@/domain/ports/inbox'
import { inboxError } from './inbox-message-repository'

export async function isInboxHandoverActive(restaurantId: string, phoneE164: string): Promise<boolean> {
  const { data, error } = await createServerSupabaseClient()
    .from('inbox_conversations')
    .select('handoff_at')
    .eq('restaurant_id', restaurantId)
    .eq('phone_e164', phoneE164)
    .maybeSingle()
  if (error) throw inboxError('handover_read', error)
  return Boolean(data?.handoff_at)
}

export async function setInboxHandover(restaurantId: string, phoneE164: string, reason: HandoverReason): Promise<void> {
  const { error } = await createServerSupabaseClient().rpc('set_inbox_handover', {
    p_restaurant_id: restaurantId,
    p_phone_e164: phoneE164,
    p_reason: reason,
  })
  if (error) throw inboxError('handover_set', error)
}

/** O4 (migration 111): atomic; true only when this call moved the conversation to "awaiting staff". */
export async function startInboxHandover(restaurantId: string, phoneE164: string, reason: DinerHandoverReason): Promise<boolean> {
  const { data, error } = await createServerSupabaseClient().rpc('start_inbox_handover', {
    p_restaurant_id: restaurantId,
    p_phone_e164: phoneE164,
    p_reason: reason,
  })
  if (error) throw inboxError('handover_start', error)
  return data === true
}

export const inboxHandoverStore: InboxHandoverStore = {
  isHandoverActive: isInboxHandoverActive,
  setHandover: setInboxHandover,
  startHandover: startInboxHandover,
}

/** F2 (W2's resolve route): ends handover and drops the agent's silence row. False = not this restaurant's. */
export async function resolveInboxConversation(restaurantId: string, conversationId: string, userId: string): Promise<boolean> {
  const { data, error } = await createServerSupabaseClient().rpc('resolve_inbox_conversation', {
    p_restaurant_id: restaurantId,
    p_conversation_id: conversationId,
    p_user_id: userId,
  })
  if (error) throw inboxError('resolve', error)
  return data === true
}

export async function reopenInboxConversation(restaurantId: string, conversationId: string): Promise<boolean> {
  const { data, error } = await createServerSupabaseClient().rpc('reopen_inbox_conversation', {
    p_restaurant_id: restaurantId,
    p_conversation_id: conversationId,
  })
  if (error) throw inboxError('reopen', error)
  return data === true
}

/** W2: unread after the reader saw `upToMessageId`; null when that message is not in this restaurant's conversation. */
export async function markInboxRead(restaurantId: string, conversationId: string, upToMessageId: string): Promise<number | null> {
  const { data, error } = await createServerSupabaseClient().rpc('mark_inbox_read', {
    p_restaurant_id: restaurantId,
    p_conversation_id: conversationId,
    p_up_to_message_id: upToMessageId,
  })
  if (error) throw inboxError('mark_read', error)
  return typeof data === 'number' ? data : null
}

const RESTAURANT_CACHE_MS = 10 * 60_000
const restaurantByPhoneNumberId = new Map<string, { id: string | null; at: number }>()

/** The send mirror's tenant: which restaurant owns this sending number. Cached per process (10 min). */
export async function restaurantIdForPhoneNumberId(phoneNumberId: string): Promise<string | null> {
  const cached = restaurantByPhoneNumberId.get(phoneNumberId)
  if (cached && Date.now() - cached.at < RESTAURANT_CACHE_MS) return cached.id
  const { data, error } = await createServerSupabaseClient()
    .from('restaurants')
    .select('id')
    .eq('kapso_phone_number_id', phoneNumberId)
    .limit(2)
  if (error) throw inboxError('restaurant_lookup', error)
  // Two restaurants on one number would make the mirror guess: record nothing.
  const id = Array.isArray(data) && data.length === 1 ? (data[0].id as string) : null
  restaurantByPhoneNumberId.set(phoneNumberId, { id, at: Date.now() })
  return id
}

/** Test seam. */
export function _clearRestaurantLookupCache(): void {
  restaurantByPhoneNumberId.clear()
}
