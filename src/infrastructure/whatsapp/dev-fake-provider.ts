/**
 * INBOX-001 W2 (R16): a local-only WhatsApp provider for browser walks
 * (`WHATSAPP_PROVIDER=fake`). Nothing leaves the machine and nothing is
 * logged. Refused outside NODE_ENV=development/test (provider-factory).
 *
 * Scripted failures, so a walk can show the failure states:
 *   text containing "#fail"   → Meta 131026 (undeliverable)
 *   text containing "#window" → Meta 131047 (24 h window closed)
 * Template sends always succeed; template management is not faked.
 */
import type { WhatsAppMessagingPort } from '@/domain/ports/whatsapp-messaging'
import type { WhatsAppTemplatePort } from '@/domain/ports/whatsapp-templates'
import type { SendResult } from '@/domain/value-objects/send-result'

let counter = 0

function ok(): SendResult {
  counter += 1
  return { ok: true, kapsoMessageId: `wamid.devfake-${Date.now()}-${counter}`, raw: {} }
}

function scripted(text: string): SendResult {
  if (text.includes('#window')) return { ok: false, kapsoMessageId: null, raw: null, error: { title: 'kapso_send_error', details: '(#131047) Re-engagement message (dev fake)' } }
  if (text.includes('#fail')) return { ok: false, kapsoMessageId: null, raw: null, error: { title: 'kapso_send_error', details: '(#131026) Message undeliverable (dev fake)' } }
  return ok()
}

export function devFakeMessaging(): WhatsAppMessagingPort {
  const accept = async (): Promise<SendResult> => ok()
  return {
    sendText: async (_phoneNumberId, _to, text) => scripted(text),
    sendImage: accept,
    sendInteractiveButtons: accept,
    sendInteractiveList: accept,
    sendCtaUrlButton: accept,
    sendInteractiveFlow: accept,
  }
}

export function devFakeTemplates(): WhatsAppTemplatePort {
  const refuse = async (): Promise<never> => {
    throw new Error('dev fake provider: template management is not faked')
  }
  return {
    createTemplate: refuse,
    editTemplate: refuse,
    listTemplates: async () => [],
    getTemplate: async () => null,
    deleteTemplate: async () => false,
    resolveWabaId: async () => null,
    sendTemplate: async () => ok(),
  }
}

/** The fake may only run in local development or tests, never in a production build. */
export function devFakeAllowed(nodeEnv: string | undefined): boolean {
  return nodeEnv === 'development' || nodeEnv === 'test'
}
