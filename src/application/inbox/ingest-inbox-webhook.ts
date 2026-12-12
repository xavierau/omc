import { extractInboxEvents, type InboxInboundEvent } from '@/domain/inbox/extract-inbox-events'
import { inboundSentAt } from '@/domain/inbox/inbound-timestamp'
import { toContactName, toInboxPhone } from '@/domain/inbox/inbox-phone'
import type { InboundRecordInput, InboundRecordResult, InboxLogFn } from '@/domain/ports/inbox'
import type { InboxStatusEvent } from '@/domain/inbox/extract-inbox-events'
import { safeErrorText, type InboxCipher } from './inbox-cipher'

/**
 * INBOX-001 AC-1 / AC-3 / R4: store every inbound message and apply every
 * delivery status of one webhook POST to the restaurant's inbox, before any
 * routing. Each message is isolated: a failure is logged (ids only, R10) and
 * the rest still land; this function never throws, so the webhook and the bot
 * are never affected by the inbox (R3: no key → rows with no body).
 */
export interface IngestInboxDeps {
  cipher: () => InboxCipher
  recordInbound: (input: InboundRecordInput) => Promise<InboundRecordResult>
  applyStatuses: (restaurantId: string, events: readonly InboxStatusEvent[]) => Promise<number>
  now: () => Date
}

export interface IngestResult {
  stored: number
  duplicates: number
  statusesApplied: number
}

async function storeOne(event: InboxInboundEvent, restaurantId: string, deps: IngestInboxDeps): Promise<boolean | null> {
  const phoneE164 = toInboxPhone(event.from)
  if (!phoneE164) return null
  const result = await deps.recordInbound({
    restaurantId,
    phoneE164,
    contactName: toContactName(event.contactName),
    providerMessageId: event.providerMessageId,
    sentAtIso: inboundSentAt(event.timestampRaw, deps.now()),
    messageType: event.content.type,
    body: deps.cipher().seal(event.content.text),
  })
  return !result.duplicate
}

export async function ingestInboxWebhook(body: unknown, restaurantId: string, log: InboxLogFn, deps: IngestInboxDeps): Promise<IngestResult> {
  const result: IngestResult = { stored: 0, duplicates: 0, statusesApplied: 0 }
  const events = extractInboxEvents(body)
  for (const event of events.inbound) {
    try {
      const stored = await storeOne(event, restaurantId, deps)
      if (stored === true) result.stored += 1
      if (stored === false) result.duplicates += 1
    } catch (err) {
      log('error', 'inbox.ingest_failed', { restaurantId, providerMessageId: event.providerMessageId, error: safeErrorText(err) })
    }
  }
  if (events.statuses.length > 0) {
    try {
      result.statusesApplied = await deps.applyStatuses(restaurantId, events.statuses)
    } catch (err) {
      log('error', 'inbox.status_failed', { restaurantId, error: safeErrorText(err) })
    }
  }
  if (events.inbound.length + events.statuses.length > 0) log('info', 'inbox.ingested', { restaurantId, ...result })
  return result
}
