/**
 * INBOX-001 W2 AC-8 / AC-9: retry a failed staff text, mark read, resolve and
 * reopen. Retry is claimed atomically in SQL (claim_inbox_retry, migration
 * 110), so a double click or two tabs make ONE provider call (R14); the loser
 * gets 409 retry_in_progress. Retry, resolve and reopen each write one audit
 * row (R11). Everything is scoped to the actor's restaurant (R1).
 */
import { providerErrorText, sendFailureCode } from '@/domain/inbox/staff-send-rules'
import { openBody } from './inbox-dto'
import { assertSendAllowed, targetOf, writableConversation, type StaffSendOutcome } from './send-staff-message'
import { audit, InboxRequestError, notFound, requireKeyring, type InboxActor, type StaffInboxDeps } from './staff-inbox-types'
import { safeErrorText } from './inbox-cipher'
import { claimForSend } from './assign-conversation'

async function retryablePreflight(deps: StaffInboxDeps, actor: InboxActor, conversationId: string, messageId: string) {
  const conv = await writableConversation(deps, actor, conversationId)
  const message = await deps.store.findMessage(actor.restaurantId, conversationId, messageId)
  if (!message) throw notFound()
  if (message.kind !== 'out' || message.automated || message.status !== 'failed') throw new InboxRequestError(409, 'not_retryable')
  if (message.messageType !== 'text') throw new InboxRequestError(422, 'retry_text_only')
  if ((await deps.windows.openUntil(actor.restaurantId, conv.phoneE164)) === null) throw new InboxRequestError(422, 'window_closed')
  return conv
}

export async function retryStaffMessage(
  deps: StaffInboxDeps,
  actor: InboxActor,
  conversationId: string,
  messageId: string
): Promise<StaffSendOutcome> {
  const keyring = requireKeyring(deps)
  assertSendAllowed(deps, actor)
  const conv = await retryablePreflight(deps, actor, conversationId, messageId)
  const claim = await deps.store.claimRetry(actor.restaurantId, conversationId, messageId)
  if (!claim) throw new InboxRequestError(409, 'retry_in_progress')
  const release = () => deps.store.finishRetry(actor.restaurantId, messageId, claim.claimedAt, { status: 'failed', providerMessageId: null, statusError: null })
  const text = openBody(keyring, claim.body)
  if (text === null) {
    await release()
    throw new InboxRequestError(422, 'retry_unavailable')
  }
  // INBOX-002 R3 / F4: only the assignee (or the first sender on an unassigned conversation) retries; a refused claim releases the retry claim.
  await claimForSend(deps, actor, conversationId, release)
  const result = await deps.sender.sendText(targetOf(actor, conv), text)
  const ok = result.ok && result.kapsoMessageId !== null
  const statusError = ok ? null : providerErrorText(result.error)
  // W2c F5: the provider has answered; a failed write is logged, never a 500 that invites another resend.
  await deps.store
    .finishRetry(actor.restaurantId, messageId, claim.claimedAt, { status: ok ? 'sent' : 'failed', providerMessageId: ok ? result.kapsoMessageId : null, statusError })
    .then((done) => (done ? undefined : Promise.reject(new Error('inbox.finish_retry matched no claim'))))
    .catch((err) => deps.log('error', 'inbox.staff_retry_finish_failed', { restaurantId: actor.restaurantId, conversationId, messageId, error: safeErrorText(err) }))
  await audit(deps, actor, 'inbox.retry', conversationId, messageId)
  deps.log(ok ? 'info' : 'warn', 'inbox.staff_retry', { restaurantId: actor.restaurantId, conversationId, messageId, ok })
  const message = await deps.store.findMessage(actor.restaurantId, conversationId, messageId).catch(() => null)
  const names = await deps.names.namesFor([actor.userId]).catch(() => new Map<string, string>())
  return {
    ok,
    code: statusError === null ? null : sendFailureCode(statusError),
    message: {
      id: messageId,
      direction: 'out',
      author: 'staff',
      staffName: names.get(actor.userId) ?? null,
      type: 'text',
      text,
      purged: false,
      templateName: null,
      sentAt: message?.sentAt ?? deps.now().toISOString(),
      status: ok ? 'sent' : 'failed',
      statusError,
      retryable: !ok,
      media: null,
    },
  }
}

/** AC-9: unread becomes the inbound messages newer than the newest one the reader saw. */
export async function markInboxConversationRead(deps: StaffInboxDeps, actor: InboxActor, conversationId: string, upToMessageId: string) {
  requireKeyring(deps)
  const unread = await deps.store.markRead(actor.restaurantId, conversationId, upToMessageId)
  if (unread === null) throw notFound()
  return { unread }
}

/** F2: resolving ends handover; the diner's next message gets normal bot handling. */
export async function resolveInboxConversationAction(deps: StaffInboxDeps, actor: InboxActor, conversationId: string) {
  requireKeyring(deps)
  if (!(await deps.store.resolve(actor.restaurantId, conversationId, actor.userId))) throw notFound()
  await audit(deps, actor, 'inbox.resolve', conversationId, null)
  return { resolved: true }
}

export async function reopenInboxConversationAction(deps: StaffInboxDeps, actor: InboxActor, conversationId: string) {
  requireKeyring(deps)
  if (!(await deps.store.reopen(actor.restaurantId, conversationId))) throw notFound()
  await audit(deps, actor, 'inbox.reopen', conversationId, null)
  return { resolved: false }
}
