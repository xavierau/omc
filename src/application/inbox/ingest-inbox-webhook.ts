import { extractInboxEvents, type InboxInboundEvent } from '@/domain/inbox/extract-inbox-events'
import { inboundSentAt } from '@/domain/inbox/inbound-timestamp'
import { toContactName, toInboxPhone } from '@/domain/inbox/inbox-phone'
import type { InboxMediaKind } from '@/domain/inbox/inbound-media'
import type { InboundRecordInput, InboundRecordResult, InboxLogFn } from '@/domain/ports/inbox'
import type { InboxStatusEvent } from '@/domain/inbox/extract-inbox-events'
import { safeErrorText, type InboxCipher } from './inbox-cipher'
import { handOffInboxMedia, type HandoffVerdict, type MediaHandoffDeps } from './hand-off-inbox-media'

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
 * is never the download itself: the webhook answers first.
 *
 * W1a-fix1 F1: `mediaMessageIds` lists only the media messages whose job was
 * handed off (hand-off-inbox-media.ts decides, a redelivery included); the
 * router leaves those to the job (D4, AC-6). Every other media message of the
 * POST (no row, no job, no sending number) is in `mediaFallback` with its
 * caption, and the webhook routes it today's way.
 */
export interface IngestInboxDeps extends MediaHandoffDeps {
  cipher: () => InboxCipher
  recordInbound: (input: InboundRecordInput) => Promise<InboundRecordResult>
  applyStatuses: (restaurantId: string, events: readonly InboxStatusEvent[]) => Promise<number>
  now: () => Date
}

/** A media message the webhook routes itself (F1): its kind and caption, in memory only (never logged). */
export interface MediaFallback {
  kind: InboxMediaKind
  caption: string | null
}

export interface IngestResult {
  stored: number
  duplicates: number
  statusesApplied: number
  /** Provider message ids of the photos / voice notes the media job routes (handed off). */
  mediaMessageIds: string[]
  /** Provider message id → the photos / voice notes of this POST the webhook routes itself. */
  mediaFallback: Map<string, MediaFallback>
}

interface Stored {
  duplicate: boolean
  verdict: HandoffVerdict | null
}

function bodyOf(event: InboxInboundEvent, deps: IngestInboxDeps) {
  const { media, text } = event.content
  if (!media) return deps.cipher().seal(text)
  return media.caption ? deps.cipher().seal(media.caption) : null
}

async function storeOne(event: InboxInboundEvent, restaurantId: string, deps: IngestInboxDeps, log: InboxLogFn): Promise<Stored | null> {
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
  const media = event.content.media
  const target = { restaurantId, messageId: result.messageId, duplicate: result.duplicate }
  return { duplicate: result.duplicate, verdict: media ? await handOffInboxMedia(media, target, deps, log) : null }
}

async function storeAll(events: readonly InboxInboundEvent[], restaurantId: string, deps: IngestInboxDeps, log: InboxLogFn, result: IngestResult): Promise<void> {
  for (const event of events) {
    let stored: Stored | null = null
    try {
      stored = await storeOne(event, restaurantId, deps, log)
      if (stored) result[stored.duplicate ? 'duplicates' : 'stored'] += 1
    } catch (err) {
      log('error', 'inbox.ingest_failed', { restaurantId, providerMessageId: event.providerMessageId, error: safeErrorText(err) })
    }
    const media = event.content.media
    if (!media) continue
    if (stored?.verdict === 'deferred') result.mediaMessageIds.push(event.providerMessageId)
    else result.mediaFallback.set(event.providerMessageId, { kind: media.kind, caption: media.caption })
  }
}

export async function ingestInboxWebhook(body: unknown, restaurantId: string, log: InboxLogFn, deps: IngestInboxDeps): Promise<IngestResult> {
  const events = extractInboxEvents(body)
  const result: IngestResult = { stored: 0, duplicates: 0, statusesApplied: 0, mediaMessageIds: [], mediaFallback: new Map() }
  await storeAll(events.inbound, restaurantId, deps, log, result)
  if (events.statuses.length > 0) {
    try {
      result.statusesApplied = await deps.applyStatuses(restaurantId, events.statuses)
    } catch (err) {
      log('error', 'inbox.status_failed', { restaurantId, error: safeErrorText(err) })
    }
  }
  const { stored, duplicates, statusesApplied } = result
  const media = { media: result.mediaMessageIds.length, mediaFallback: result.mediaFallback.size }
  if (events.inbound.length + events.statuses.length > 0) log('info', 'inbox.ingested', { restaurantId, stored, duplicates, statusesApplied, ...media })
  return result
}
