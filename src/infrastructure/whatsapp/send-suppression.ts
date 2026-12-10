/**
 * INBOX-001 W2c F3 (owner rule O1): while a conversation is handed over to
 * staff, the webhook still runs the handlers that change state (a booking
 * confirm code, a receipt points claim, a Flow submission), but no bot message
 * may reach the diner. Those handlers send through module-level helpers deep
 * in their call chains, so instead of threading a flag through each of them,
 * the caller runs them inside `withBotSendsSuppressed` and the automated
 * ports (provider-factory.ts) refuse every send made in that async scope: no
 * provider call, no inbox mirror row, a failed SendResult the handlers already
 * treat as "not sent". The scope is per async call chain (AsyncLocalStorage),
 * so other requests and staff sends (the base ports) are never affected.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { WhatsAppMessagingPort } from '@/domain/ports/whatsapp-messaging'
import type { WhatsAppTemplatePort } from '@/domain/ports/whatsapp-templates'
import type { SendResult } from '@/domain/value-objects/send-result'

interface SuppressionScope {
  suppressed: number
}

const scope = new AsyncLocalStorage<SuppressionScope>()

export const SUPPRESSED_TITLE = 'suppressed_inbox_handover'

/** Runs `fn` with every automated send refused; returns its result and how many sends were refused. */
export async function withBotSendsSuppressed<T>(fn: () => Promise<T>): Promise<{ result: T; suppressed: number }> {
  const state: SuppressionScope = { suppressed: 0 }
  const result = await scope.run(state, fn)
  return { result, suppressed: state.suppressed }
}

/** The refusal when the caller is inside a suppression scope, else null. */
function refusal(): SendResult | null {
  const state = scope.getStore()
  if (!state) return null
  state.suppressed += 1
  return { ok: false, kapsoMessageId: null, raw: null, error: { title: SUPPRESSED_TITLE } }
}

function guard<A extends unknown[]>(send: (...args: A) => Promise<SendResult>): (...args: A) => Promise<SendResult> {
  return (...args) => {
    const refused = refusal()
    return refused ? Promise.resolve(refused) : send(...args)
  }
}

export function suppressibleMessaging(base: WhatsAppMessagingPort): WhatsAppMessagingPort {
  return {
    sendText: guard(base.sendText.bind(base)),
    sendImage: guard(base.sendImage.bind(base)),
    sendInteractiveButtons: guard(base.sendInteractiveButtons.bind(base)),
    sendInteractiveList: guard(base.sendInteractiveList.bind(base)),
    sendCtaUrlButton: guard(base.sendCtaUrlButton.bind(base)),
    sendInteractiveFlow: guard(base.sendInteractiveFlow.bind(base)),
  }
}

export function suppressibleTemplates(base: WhatsAppTemplatePort): WhatsAppTemplatePort {
  return {
    createTemplate: (wabaId, params) => base.createTemplate(wabaId, params),
    editTemplate: (wabaId, metaTemplateId, edit) => base.editTemplate(wabaId, metaTemplateId, edit),
    listTemplates: (wabaId) => base.listTemplates(wabaId),
    getTemplate: (wabaId, templateId) => base.getTemplate(wabaId, templateId),
    deleteTemplate: (wabaId, templateName) => base.deleteTemplate(wabaId, templateName),
    resolveWabaId: (phoneNumberId) => base.resolveWabaId(phoneNumberId),
    sendTemplate: guard(base.sendTemplate.bind(base)),
  }
}
