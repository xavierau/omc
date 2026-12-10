import type { MirroredContent } from '@/domain/inbox/describe-outbound'
import { toInboxPhone } from '@/domain/inbox/inbox-phone'
import type { AutomatedRecordInput } from '@/domain/ports/inbox'
import type { SendResult } from '@/domain/value-objects/send-result'
import type { InboxCipher } from './inbox-cipher'

/**
 * INBOX-001 AC-2 / R9: a successful automated send appears in the diner's
 * thread for the restaurant that owns the sending number (kind out,
 * automated). Failed or skipped sends record nothing. The text is what the
 * diner saw (describe-outbound), sealed (R3); a template by its name only.
 * Returns false when there was nothing to record, or when the restaurant's
 * inbox is switched off (W2d, spec O7).
 */
export interface RecordAutomatedSendDeps {
  cipher: () => InboxCipher
  restaurantFor: (phoneNumberId: string) => Promise<string | null>
  /** W2d: the restaurant's inbox switch (never throws; a failed read is OFF). */
  inboxEnabled: (restaurantId: string) => Promise<boolean>
  record: (input: AutomatedRecordInput) => Promise<string | null>
  now: () => Date
}

export interface AutomatedSend {
  phoneNumberId: string
  to: string
  content: MirroredContent
  result: SendResult
}

export async function recordAutomatedSend(send: AutomatedSend, deps: RecordAutomatedSendDeps): Promise<boolean> {
  const providerMessageId = send.result.ok ? send.result.kapsoMessageId : null
  const phoneE164 = toInboxPhone(send.to)
  if (!providerMessageId || !phoneE164) return false
  const restaurantId = await deps.restaurantFor(send.phoneNumberId)
  if (!restaurantId || !(await deps.inboxEnabled(restaurantId))) return false
  const { text, messageType, templateName } = send.content
  await deps.record({
    restaurantId,
    phoneE164,
    providerMessageId,
    sentAtIso: deps.now().toISOString(),
    messageType,
    body: text ? deps.cipher().seal(text) : null,
    templateName,
  })
  return true
}
