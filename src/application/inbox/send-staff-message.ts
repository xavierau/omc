/**
 * INBOX-001 W2 AC-7 / AC-8: a staff member replies from the inbox, with free
 * text inside the 24 h window (R14) or an approved template after it (R7,
 * R15). The send goes through the undecorated provider port (never mirrored as
 * automated). W2c F5: the message is recorded BEFORE the provider call
 * (pending) and finished after it; a send that went out sets handover (F1, W2c
 * F6), a failed one does not. The body is sealed before it is stored; the
 * whatsapp_messages row says "[staff message]" or the template name, never the
 * text (R10). One audit row per send: send_text, send_template or send_failed
 * (R11). A failed send is still recorded (status failed, error code + title),
 * so the bubble shows it and Retry can resend it.
 * INBOX-002 R3 (+ W1 r2 F4, F6): after the pending row and BEFORE the
 * provider call, the send claims the conversation (claimForSend): another
 * user's conversation → 409 assigned_to_other, resolved meanwhile → 409
 * conversation_resolved; the pending row is discarded and nothing is sent. A
 * send refused earlier, or whose pending row fails, never claims.
 */
import { fillTemplate } from '@/domain/inbox/template-variables'
import { providerErrorText, sendFailureCode, staffTextError, templateRefusal } from '@/domain/inbox/staff-send-rules'
import type { SealedText } from '@/domain/inbox/inbox-keyring'
import type { InboxConversationRef, RetryResult, StaffSendTarget } from '@/domain/ports/staff-inbox'
import type { SendResult } from '@/domain/value-objects/send-result'
import type { InboxMessageDto } from './inbox-dto'
import { safeErrorText } from './inbox-cipher'
import { claimForSend } from './assign-conversation'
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

interface Pending {
  conv: InboxConversationRef
  text: string
  body: SealedText
  messageType: 'text' | 'template'
  templateName: string | null
}

interface Started extends Pending {
  messageId: string
  sentAt: string
}

/** W2c F5: the row exists BEFORE the provider call (pending), so an accepted message is always in the thread. */
async function startSend(deps: StaffInboxDeps, actor: InboxActor, pending: Pending): Promise<Started> {
  const sentAt = deps.now().toISOString()
  const messageId = await deps.store.recordStaffSend({
    restaurantId: actor.restaurantId,
    conversationId: pending.conv.id,
    authorUserId: actor.userId,
    sentAtIso: sentAt,
    providerMessageId: null,
    messageType: pending.messageType,
    body: pending.body,
    templateName: pending.templateName,
    status: 'pending',
    statusError: null,
  })
  if (!messageId) throw notFound()
  return { ...pending, messageId, sentAt }
}

/** F4: the undo for a send the claim refused: the pending row goes. */
const discardOf = (deps: StaffInboxDeps, actor: InboxActor, sent: Started) => () => deps.store.discardStaffSend(actor.restaurantId, sent.messageId)

/**
 * W2c F5: stores the provider's answer. Once the provider answered, nothing
 * here may fail the request (an error would invite staff to send again): a
 * finishing write that throws or matches nothing is logged (ids, pg code) and
 * the message stays in the thread as pending.
 */
async function finishSend(deps: StaffInboxDeps, actor: InboxActor, sent: Started, result: RetryResult): Promise<void> {
  const ids = { restaurantId: actor.restaurantId, conversationId: sent.conv.id, messageId: sent.messageId }
  try {
    if (await deps.store.finishStaffSend(actor.restaurantId, sent.messageId, result)) return
    deps.log('error', 'inbox.staff_send_finish_failed', { ...ids, error: 'no_pending_row' })
  } catch (err) {
    deps.log('error', 'inbox.staff_send_finish_failed', { ...ids, error: safeErrorText(err) })
  }
}

async function completeSend(deps: StaffInboxDeps, actor: InboxActor, sent: Started, providerResult: SendResult): Promise<StaffSendOutcome> {
  const ok = providerResult.ok && providerResult.kapsoMessageId !== null
  const statusError = ok ? null : providerErrorText(providerResult.error)
  await finishSend(deps, actor, sent, { status: ok ? 'sent' : 'failed', providerMessageId: ok ? providerResult.kapsoMessageId : null, statusError })
  const { messageId } = sent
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
      sentAt: sent.sentAt,
      status: ok ? 'sent' : 'failed',
      statusError,
      retryable: !ok && sent.messageType === 'text',
      media: null,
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
  const started = await startSend(deps, actor, { conv, text, body: keyring.seal(text), messageType: 'text', templateName: null })
  await claimForSend(deps, actor, conv.id, discardOf(deps, actor, started))
  const result = await deps.sender.sendText(targetOf(actor, conv), text)
  return completeSend(deps, actor, started, result)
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
  const started = await startSend(deps, actor, { conv, text, body: keyring.seal(text), messageType: 'template', templateName: template.name })
  await claimForSend(deps, actor, conv.id, discardOf(deps, actor, started))
  const result = await deps.sender.sendTemplate(targetOf(actor, conv), template, input.variables)
  return completeSend(deps, actor, started, result)
}
