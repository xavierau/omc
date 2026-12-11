/**
 * INBOX-001 W2: the staff inbox's lookups outside the inbox tables — the
 * restaurant's templates (R7), the diner's consent (R15), the open service
 * window (R14), the audit row (R11, admin_audit_logs from migration 012) and
 * staff display names. Every query is scoped by restaurant_id (R1).
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { consentStateFrom, type InboxTemplate } from '@/domain/inbox/staff-send-rules'
import type {
  InboxAudit,
  InboxConsentReader,
  InboxTemplateStore,
  InboxWindowReader,
  StaffNameLookup,
} from '@/domain/ports/staff-inbox'
import { inboxError } from './inbox-message-repository'
import { findOpenWindow } from './conversation-window-repository'
import { findStaffDisplayName } from './booking-room-repository'

interface StoredComponent {
  type?: string
  format?: string
  text?: string
  buttons?: Array<{ type?: string; url?: string }>
}

const HAS_VARIABLE = /\{\{\s*[A-Za-z0-9_]+\s*\}\}/

/** A header or button that needs a send-time value the inbox does not collect in slice 1. */
function needsExtraParams(components: StoredComponent[]): boolean {
  return components.some((c) => {
    if (c.type === 'HEADER') return (c.format ?? 'TEXT') !== 'TEXT' || HAS_VARIABLE.test(c.text ?? '')
    if (c.type === 'BUTTONS') return (c.buttons ?? []).some((b) => b.type === 'COPY_CODE' || (b.type === 'URL' && HAS_VARIABLE.test(b.url ?? '')))
    return false
  })
}

export function toInboxTemplate(row: Record<string, unknown>): InboxTemplate {
  const components = Array.isArray(row.components) ? (row.components as StoredComponent[]) : []
  const body = components.find((c) => c.type === 'BODY')
  return {
    id: row.id as string,
    name: row.name as string,
    language: row.language as string,
    category: row.category === 'MARKETING' ? 'MARKETING' : 'UTILITY',
    status: row.status as string,
    bodyText: typeof body?.text === 'string' ? body.text : null,
    needsExtraParams: needsExtraParams(components),
  }
}

const TEMPLATE_COLUMNS = 'id, name, language, category, status, components'

export const inboxTemplateStore: InboxTemplateStore = {
  async find(restaurantId, templateId) {
    const { data, error } = await createServerSupabaseClient()
      .from('whatsapp_templates')
      .select(TEMPLATE_COLUMNS)
      .eq('restaurant_id', restaurantId)
      .eq('id', templateId)
      .neq('status', 'deleted')
      .maybeSingle()
    if (error) throw inboxError('template_find', error)
    return data ? toInboxTemplate(data) : null
  },
  async listForPanel(restaurantId) {
    const { data, error } = await createServerSupabaseClient()
      .from('whatsapp_templates')
      .select(TEMPLATE_COLUMNS)
      .eq('restaurant_id', restaurantId)
      .in('status', ['approved', 'pending'])
      .order('name', { ascending: true })
      .limit(200)
    if (error) throw inboxError('template_list', error)
    return (data ?? []).map(toInboxTemplate)
  },
}

export const inboxConsentReader: InboxConsentReader = {
  async consentFor(restaurantId, phoneE164, memberUnsubscribed) {
    const { data, error } = await createServerSupabaseClient()
      .from('consent_records')
      .select('category, status, captured_at')
      .eq('restaurant_id', restaurantId)
      .eq('phone_e164', phoneE164)
      .order('captured_at', { ascending: false })
      .limit(50)
    if (error) throw inboxError('consent_lookup', error)
    const rows = (data ?? []).map((r) => ({ category: r.category as string, status: r.status as string, capturedAt: r.captured_at as string }))
    return consentStateFrom(rows, memberUnsubscribed)
  },
}

export const inboxWindowReader: InboxWindowReader = {
  async openUntil(restaurantId, phoneE164) {
    const window = await findOpenWindow({ restaurantId, phoneE164 })
    return window ? window.snapshot.expiresAt : null
  },
}

/** R11: ids only — the details JSON carries restaurant, conversation and message ids, never text or phone. INBOX-002 R5: plus old/new assignee ids. */
export const inboxAudit: InboxAudit = {
  async record(entry) {
    const { error } = await createServerSupabaseClient().from('admin_audit_logs').insert({
      user_id: entry.actorUserId,
      action: entry.action,
      resource_type: 'inbox_conversation',
      resource_id: entry.conversationId,
      details: {
        restaurant_id: entry.restaurantId,
        conversation_id: entry.conversationId,
        message_id: entry.messageId,
        ...(entry.assignment ? { from_user_id: entry.assignment.fromUserId, to_user_id: entry.assignment.toUserId } : {}),
      },
    })
    if (error) throw inboxError('audit', error)
  },
}

export const staffNameLookup: StaffNameLookup = {
  async namesFor(userIds) {
    const pairs = await Promise.all(userIds.map(async (id) => [id, await findStaffDisplayName(id)] as const))
    return new Map(pairs.filter((p): p is readonly [string, string] => p[1] !== null))
  },
}
