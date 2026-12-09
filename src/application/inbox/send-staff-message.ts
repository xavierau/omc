/**
 * INBOX-001 W2 AC-7 / AC-8: a staff member replies from the inbox, with free
 * text inside the 24 h window (R14) or an approved template after it (R7,
 * R15). The send goes through the undecorated provider port (never mirrored as
 * automated) and is then recorded with W1's record_inbox_staff_send, which
 * sets handover (F1). The body is sealed before it is stored; the
 * whatsapp_messages row says "[staff message]" or the template name, never the
 * text (R10). One audit row per send: send_text, send_template or send_failed
 * (R11). A failed send is still recorded (status failed, error code + title),
 * so the bubble shows it and Retry can resend it.
 */
import { fillTemplate } from '@/domain/inbox/template-variables'
import { providerErrorText, sendFailureCode, staffTextError, templateRefusal } from '@/domain/inbox/staff-send-rules'
import type { SealedText } from '@/domain/inbox/inbox-keyring'
import type { InboxConversationRef, StaffSendTarget } from '@/domain/ports/staff-inbox'
import type { SendResult } from '@/domain/value-objects/send-result'
import type { InboxMessageDto } from './inbox-dto'
import { audit, InboxRequestError, notFound, requireKeyring, type InboxActor, type StaffInboxDeps } from './staff-inbox-types'

export interface StaffSendOutcome {
  ok: boolean
  /** Null on success; window_closed (Meta 131047) or send_failed. */
  code: 'window_closed' | 'send_failed' | null
  message: InboxMessageDto
}

/** Not found → 404; resolved → 409 (read-only until reopened, AC-9). */
export async function writableConversation(deps: StaffInboxDeps, actor: InboxActor, conversationId: string): Promise<InboxConversationRef> {
  const conv = await deps.store.findConversation(actor.restaurantId, conversationId)
  if (!conv) throw notFound()
  if (conv.resolvedAt !== null) throw new InboxRequestError(409, 'conversation_resolved')
  return conv
}

export function assertSendAllowed(deps: StaffInboxDeps, actor: InboxActor): void {
  if (!deps.allowSend(actor.userId)) throw new InboxRequestError(429, 'rate_limited')
}

export function targetOf(actor: InboxActor, conv: InboxConversationRef): StaffSendTarget {
  return { restaurantId: actor.restaurantId, phoneE164: conv.phoneE164, memberId: conv.memberId }
}

interface Sent {
  conv: InboxConversationRef
  result: SendResult
  text: string
  body: SealedText
  messageType: 'text' | 'template'
  templateName: string | null
}

async function recordSend(deps: StaffInboxDeps, actor: InboxActor, sent: Sent): Promise<StaffSendOutcome> {
  const ok = sent.result.ok && sent.result.kapsoMessageId !== null
  const statusError = ok ? null : providerErrorText(sent.result.error)
  const sentAt = deps.now().toISOString()
  const messageId = await deps.store.recordStaffSend({
    restaurantId: actor.restaurantId,
    conversationId: sent.conv.id,
    authorUserId: actor.userId,
    sentAtIso: sentAt,
    providerMessageId: ok ? sent.result.kapsoMessageId : null,
    messageType: sent.messageType,
    body: sent.body,
    templateName: sent.templateName,
    status: ok ? 'sent' : 'failed',
    statusError,
  })
  if (!messageId) throw notFound()
  const action = !ok ? 'inbox.send_failed' : sent.messageType === 'text' ? 'inbox.send_text' : 'inbox.send_template'
  await audit(deps, actor, action, sent.conv.id, messageId)
  deps.log(ok ? 'info' : 'warn', 'inbox.staff_send', { restaurantId: actor.restaurantId, conversationId: sent.conv.id, messageId, ok })
  const names = await deps.names.namesFor([actor.userId]).catch(() => new Map<string, string>())
  return {
    ok,
    code: statusError === null ? null : sendFailureCode(statusError),
    message: {
      id: messageId,
      direction: 'out',
      author: 'staff',
      staffName: names.get(actor.userId) ?? null,
      type: sent.messageType,
      text: sent.text,
      purged: false,
      templateName: sent.templateName,
      sentAt,
      status: ok ? 'sent' : 'failed',
      statusError,
      retryable: !ok && sent.messageType === 'text',
    },
  }
}

export async function sendStaffText(deps: StaffInboxDeps, actor: InboxActor, conversationId: string, text: string): Promise<StaffSendOutcome> {
  const textError = staffTextError(text)
  if (textError) throw new InboxRequestError(422, textError)
  const keyring = requireKeyring(deps)
  assertSendAllowed(deps, actor)
  const conv = await writableConversation(deps, actor, conversationId)
  if ((await deps.windows.openUntil(actor.restaurantId, conv.phoneE164)) === null) {
    throw new InboxRequestError(422, 'window_closed')
  }
  const body = keyring.seal(text)
  const result = await deps.sender.sendText(targetOf(actor, conv), text)
  return recordSend(deps, actor, { conv, result, text, body, messageType: 'text', templateName: null })
}

export async function sendStaffTemplate(
  deps: StaffInboxDeps,
  actor: InboxActor,
  conversationId: string,
  input: { templateId: string; variables: Readonly<Record<string, string>> }
): Promise<StaffSendOutcome> {
  const keyring = requireKeyring(deps)
  assertSendAllowed(deps, actor)
  const conv = await writableConversation(deps, actor, conversationId)
  const template = await deps.templates.find(actor.restaurantId, input.templateId)
  if (!template) throw notFound()
  const consent = await deps.consent.consentFor(actor.restaurantId, conv.phoneE164, conv.memberUnsubscribed)
  const refusal = templateRefusal(template, input.variables, consent)
  if (refusal) throw new InboxRequestError(422, refusal)
  const text = fillTemplate(template.bodyText ?? '', input.variables)
  const result = await deps.sender.sendTemplate(targetOf(actor, conv), template, input.variables)
  return recordSend(deps, actor, { conv, result, text, body: keyring.seal(text), messageType: 'template', templateName: template.name })
}
