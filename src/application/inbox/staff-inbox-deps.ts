/**
 * INBOX-001 W2: composition root of the staff inbox (as inbox-deps.ts for the
 * write side). Staff sends use the BASE provider ports — never the automated
 * mirror — inside recordOutboundSend, so the whatsapp_messages row is written
 * with "[staff message]" or the template name as its preview, never the text
 * (R10). Route tests replace this module with fakes.
 */
import { loadInboxKeyring } from '@/infrastructure/config/inbox-encryption-config'
import { getBaseMessagingProvider, getBaseTemplateProvider } from '@/infrastructure/whatsapp/provider-factory'
import { getRestaurantPhoneNumberId } from '@/infrastructure/supabase/repositories/restaurant-repository'
import { staffInboxStore } from '@/infrastructure/supabase/repositories/inbox-staff-repository'
import { inboxAssignmentStore } from '@/infrastructure/supabase/repositories/inbox-assignment-repository'
import {
  inboxAudit,
  inboxConsentReader,
  inboxTemplateStore,
  inboxWindowReader,
  staffNameLookup,
} from '@/infrastructure/supabase/repositories/inbox-staff-lookups'
import { rateLimit } from '@/infrastructure/rate-limit/rate-limiter'
import { STAFF_SENDS_PER_MINUTE, STAFF_TEXT_PREVIEW } from '@/domain/inbox/staff-send-rules'
import { placeholderNames } from '@/domain/inbox/template-variables'
import type { StaffWhatsAppSender } from '@/domain/ports/staff-inbox'
import type { SendResult } from '@/domain/value-objects/send-result'
import { recordOutboundSend } from '@/application/record-outbound-send'
import { isMessageTrackingEnabled } from '@/application/message-tracking-flag'
import type { StaffInboxDeps } from './staff-inbox-types'

const NO_SENDER: SendResult = { ok: false, kapsoMessageId: null, raw: null, error: { title: 'no_sender' } }

async function senderId(restaurantId: string): Promise<string | null> {
  return (await getRestaurantPhoneNumberId(restaurantId)) || null
}

export const staffWhatsAppSender: StaffWhatsAppSender = {
  async sendText(target, text) {
    const phoneNumberId = await senderId(target.restaurantId)
    if (!phoneNumberId) return NO_SENDER
    return recordOutboundSend({
      restaurantId: target.restaurantId,
      memberId: target.memberId,
      campaignId: null,
      phoneE164: target.phoneE164,
      category: 'utility',
      messageType: 'text',
      contentPreview: STAFF_TEXT_PREVIEW,
      trackingEnabled: isMessageTrackingEnabled(),
      send: () => getBaseMessagingProvider().sendText(phoneNumberId, target.phoneE164, text),
    })
  },
  async sendTemplate(target, template, values) {
    const phoneNumberId = await senderId(target.restaurantId)
    if (!phoneNumberId) return NO_SENDER
    const bodyParams = placeholderNames(template.bodyText ?? '').map((name) => ({ type: 'text' as const, text: values[name], parameterName: name }))
    return recordOutboundSend({
      restaurantId: target.restaurantId,
      memberId: target.memberId,
      campaignId: null,
      phoneE164: target.phoneE164,
      category: template.category === 'MARKETING' ? 'marketing' : 'utility',
      messageType: 'template',
      contentPreview: template.name,
      template: { id: template.id, name: template.name },
      trackingEnabled: isMessageTrackingEnabled(),
      send: () =>
        getBaseTemplateProvider().sendTemplate(phoneNumberId, target.phoneE164, {
          templateName: template.name,
          language: template.language,
          ...(bodyParams.length > 0 ? { bodyParams } : {}),
        }),
    })
  },
}

/** Log lines carry ids and counts only (R10). */
function inboxLog(level: 'info' | 'warn' | 'error', event: string, data: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...data })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export function staffInboxDeps(): StaffInboxDeps {
  return {
    store: staffInboxStore,
    templates: inboxTemplateStore,
    consent: inboxConsentReader,
    windows: inboxWindowReader,
    sender: staffWhatsAppSender,
    audit: inboxAudit,
    names: staffNameLookup,
    assignment: inboxAssignmentStore,
    keyring: () => loadInboxKeyring(),
    // R14: one Next process per site on Forge, so the in-process window holds per user.
    allowSend: (userId) => rateLimit(`inbox-send:${userId}`, { maxRequests: STAFF_SENDS_PER_MINUTE, windowMs: 60_000 }).success,
    now: () => new Date(),
    log: inboxLog,
  }
}
