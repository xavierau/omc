/**
 * INBOX-003 (migration 118): the media columns of inbox_messages for the media
 * job (D3), the media route (D5) and the prune (D7). Every query carries
 * restaurant_id in its WHERE (threat R1); status moves are compare-and-set.
 * Errors name the operation and the Postgres code only (R8, as
 * inbox-message-repository).
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { storedMediaInfo } from '@/domain/inbox/inbound-media'
import type {
  InboxMediaReader,
  InboxMediaRetention,
  InboxMediaRow,
  InboxMediaRows,
  StoredMediaResult,
} from '@/domain/inbox/inbox-media-ports'
import { inboxError } from './inbox-message-repository'

type Row = Record<string, unknown>
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

const JOB_COLUMNS =
  'id, conversation_id, provider_message_id, body_ciphertext, body_key_id, media_kind, media_status, media_mime, media_bytes, media_key_id, media_routed_at'

const db = () => createServerSupabaseClient()

async function phoneOf(restaurantId: string, conversationId: string): Promise<string | null> {
  const { data, error } = await db()
    .from('inbox_conversations')
    .select('phone_e164')
    .eq('restaurant_id', restaurantId)
    .eq('id', conversationId)
    .maybeSingle()
  if (error) throw inboxError('media_phone', error)
  return str((data as Row | null)?.phone_e164)
}

function toJobRow(r: Row, phoneE164: string): InboxMediaRow | null {
  const media = storedMediaInfo(r.media_kind, r.media_status, r.media_mime, r.media_bytes)
  if (!media) return null
  const ciphertext = str(r.body_ciphertext)
  const keyId = str(r.body_key_id)
  return {
    id: r.id as string,
    providerMessageId: str(r.provider_message_id),
    phoneE164,
    caption: ciphertext && keyId ? { ciphertext, keyId } : null,
    media,
    keyId: str(r.media_key_id),
    routed: r.media_routed_at !== null && r.media_routed_at !== undefined,
  }
}

async function findForJob(restaurantId: string, messageId: string): Promise<InboxMediaRow | null> {
  const { data, error } = await db()
    .from('inbox_messages')
    .select(JOB_COLUMNS)
    .eq('restaurant_id', restaurantId)
    .eq('id', messageId)
    .eq('kind', 'in')
    .maybeSingle()
  if (error) throw inboxError('media_find', error)
  const row = data as Row | null
  if (!row) return null
  const phone = await phoneOf(restaurantId, row.conversation_id as string)
  return phone ? toJobRow(row, phone) : null
}

async function updateOne(operation: string, restaurantId: string, messageId: string, patch: Row, fromStatuses: string[]): Promise<boolean> {
  const { data, error } = await db()
    .from('inbox_messages')
    .update(patch)
    .eq('restaurant_id', restaurantId)
    .eq('id', messageId)
    .in('media_status', fromStatuses)
    .select('id')
  if (error) throw inboxError(operation, error)
  return Array.isArray(data) && data.length === 1
}

const markStored = (restaurantId: string, messageId: string, result: StoredMediaResult) =>
  updateOne('media_stored', restaurantId, messageId, { media_status: 'stored', media_mime: result.mime, media_bytes: result.bytes, media_key_id: result.keyId }, ['pending', 'failed'])

const markFailed = (restaurantId: string, messageId: string) =>
  updateOne('media_failed', restaurantId, messageId, { media_status: 'failed' }, ['pending'])

async function claimRouting(restaurantId: string, messageId: string): Promise<boolean> {
  const { data, error } = await db()
    .from('inbox_messages')
    .update({ media_routed_at: new Date().toISOString() })
    .eq('restaurant_id', restaurantId)
    .eq('id', messageId)
    .is('media_routed_at', null)
    .not('media_status', 'is', null)
    .select('id')
  if (error) throw inboxError('media_claim_routing', error)
  return Array.isArray(data) && data.length === 1
}

export const inboxMediaRows: InboxMediaRows = { findForJob, markStored, markFailed, claimRouting }

export const inboxMediaReader: InboxMediaReader = {
  async findServable(restaurantId, messageId) {
    const { data, error } = await db()
      .from('inbox_messages')
      .select('media_kind, media_status, media_mime, media_key_id')
      .eq('restaurant_id', restaurantId)
      .eq('id', messageId)
      .not('media_status', 'is', null)
      .maybeSingle()
    if (error) throw inboxError('media_servable', error)
    const row = data as Row | null
    const info = row ? storedMediaInfo(row.media_kind, row.media_status, row.media_mime, null) : null
    return info ? { status: info.status, mime: info.mime, keyId: str(row?.media_key_id) } : null
  },
}

export const inboxMediaRetention: InboxMediaRetention = {
  async dueForPurge(bodyDays, limit) {
    const { data, error } = await db().rpc('inbox_media_due', { p_body_days: bodyDays, p_limit: limit })
    if (error) throw inboxError('media_due', error)
    return (Array.isArray(data) ? (data as Row[]) : []).map((r) => ({ restaurantId: r.restaurant_id as string, messageId: r.message_id as string }))
  },
  async storedIds(restaurantId, messageIds) {
    if (messageIds.length === 0) return new Set<string>()
    const { data, error } = await db().rpc('inbox_media_stored_ids', { p_restaurant_id: restaurantId, p_ids: messageIds })
    if (error) throw inboxError('media_stored_ids', error)
    // A SETOF uuid function answers a plain array of id strings.
    return new Set((Array.isArray(data) ? data : []).filter((v): v is string => typeof v === 'string'))
  },
}
