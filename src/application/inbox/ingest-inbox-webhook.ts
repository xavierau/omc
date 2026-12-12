import { extractInboxEvents, type InboxInboundEvent } from '@/domain/inbox/extract-inbox-events'
import { inboundSentAt } from '@/domain/inbox/inbound-timestamp'
import { toContactName, toInboxPhone } from '@/domain/inbox/inbox-phone'
import type { InboundRecordInput, InboundRecordResult, InboxLogFn } from '@/domain/ports/inbox'
import type { InboxStatusEvent } from '@/domain/inbox/extract-inbox-events'
import type { InboxMediaJob } from '@/domain/inbox/inbox-media-ports'
import { safeErrorText, type InboxCipher } from './inbox-cipher'

/**
 * INBOX-001 AC-1 / AC-3 / R4: store every inbound message and apply every
 * delivery status of one webhook POST to the restaurant's inbox, before any
 * routing. Each message is isolated: a failure is logged (ids only, R10) and
 * the rest still land; this function never throws, so the webhook and the bot
 * are never affected by the inbox (R3: no key → rows with no body).
 *
 * INBOX-003 D2 (threat R4, R8): a photo or voice note is stored with its
 * caption as the body (or none) and media_status 'pending', then handed to
 * `enqueueMedia` (the `inbox-media` job: download, store, route). The enqueue
 * is never the download itself: the webhook answers first. A duplicate
 * delivery stores nothing and enqueues nothing (the unique key, S1-R4).
 * `mediaMessageIds` lists every photo / voice note of the POST, so the router
 * leaves them to the job (D4, AC-6).
 */
export interface IngestInboxDeps {
  cipher: () => InboxCipher
  recordInbound: (input: InboundRecordInput) => Promise<InboundRecordResult>
  applyStatuses: (restaurantId: string, events: readonly InboxStatusEvent[]) => Promise<number>
  now: () => Date
  /** D2: hand a stored pilot photo / voice note to the media job; must not await the download. */
  enqueueMedia?: (job: InboxMediaJob) => Promise<void>
  /** The restaurant's sending number (the media download needs it); absent → no download. */
  phoneNumberId?: string | null
}

export interface IngestResult {
  stored: number
  duplicates: number
  statusesApplied: number
  /** Provider message ids of every photo / voice note in this POST (routing leaves them to the media job). */
  mediaMessageIds: string[]
}

function bodyOf(event: InboxInboundEvent, deps: IngestInboxDeps) {
  const { media, text } = event.content
  if (!media) return deps.cipher().seal(text)
  return media.caption ? deps.cipher().seal(media.caption) : null
}

/** An enqueue failure leaves the row 'pending' and is logged on its own (ids only, R8); the row stays stored. */
async function enqueueMedia(event: InboxInboundEvent, target: { restaurantId: string; messageId: string }, deps: IngestInboxDeps, log: InboxLogFn): Promise<void> {
  const media = event.content.media
  if (!media || !deps.enqueueMedia || !deps.phoneNumberId) return
  try {
    await deps.enqueueMedia({ ...target, providerMediaId: media.providerMediaId, phoneNumberId: deps.phoneNumberId, kind: media.kind })
  } catch (err) {
    log('error', 'inbox.media_enqueue_failed', { ...target, kind: media.kind, error: safeErrorText(err) })
  }
}

async function storeOne(event: InboxInboundEvent, restaurantId: string, deps: IngestInboxDeps, log: InboxLogFn): Promise<boolean | null> {
  const phoneE164 = toInboxPhone(event.from)
  if (!phoneE164) return null
  const result = await deps.recordInbound({
    restaurantId,
    phoneE164,
    contactName: toContactName(event.contactName),
    providerMessageId: event.providerMessageId,
    sentAtIso: inboundSentAt(event.timestampRaw, deps.now()),
    messageType: event.content.type,
    body: bodyOf(event, deps),
    mediaKind: event.content.media?.kind ?? null,
  })
  if (result.duplicate) return false
  await enqueueMedia(event, { restaurantId, messageId: result.messageId }, deps, log)
  return true
}

export async function ingestInboxWebhook(body: unknown, restaurantId: string, log: InboxLogFn, deps: IngestInboxDeps): Promise<IngestResult> {
  const events = extractInboxEvents(body)
  const mediaMessageIds = events.inbound.filter((e) => e.content.media !== null).map((e) => e.providerMessageId)
  const result: IngestResult = { stored: 0, duplicates: 0, statusesApplied: 0, mediaMessageIds }
  for (const event of events.inbound) {
    try {
      const stored = await storeOne(event, restaurantId, deps, log)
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
  const { mediaMessageIds: media, ...counts } = result
  if (events.inbound.length + events.statuses.length > 0) log('info', 'inbox.ingested', { restaurantId, ...counts, media: media.length })
  return result
}
