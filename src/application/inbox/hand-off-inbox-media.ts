import type { InboundMedia } from '@/domain/inbox/inbound-media'
import type { InboxMediaHandoffRows, InboxMediaJob } from '@/domain/inbox/inbox-media-ports'
import type { InboxLogFn } from '@/domain/ports/inbox'
import { safeErrorText, type InboxCipher } from './inbox-cipher'

/**
 * INBOX-003 W1a-fix1 F1: who routes a stored pilot photo / voice note.
 *
 *   'deferred'   — the media job was handed to the queue (or an earlier
 *                  delivery's job / route owns it): routeMessage leaves it.
 *   'route_here' — no job could be handed off (no sending number, the
 *                  enqueue failed): the webhook routes it now, today's way,
 *                  after taking the row's routing claim, so the job the
 *                  stale-pending sweep starts later stores the media but never
 *                  routes it a second time.
 *
 * Whatever the outcome, the row keeps the provider media id sealed with the
 * inbox key (never plaintext, never logged, R8) while it is pending, so the
 * sweep can hand the job off again.
 */
export interface MediaHandoffDeps {
  cipher: () => InboxCipher
  enqueueMedia?: (job: InboxMediaJob) => Promise<void>
  phoneNumberId?: string | null
  mediaRows?: InboxMediaHandoffRows
}

export type HandoffVerdict = 'deferred' | 'route_here'

interface Target {
  restaurantId: string
  /** The inbox_messages row id. */
  messageId: string
}

async function tryEnqueue(media: InboundMedia, target: Target, deps: MediaHandoffDeps, log: InboxLogFn): Promise<boolean> {
  if (!deps.enqueueMedia) return false
  if (!deps.phoneNumberId) {
    log('warn', 'inbox.media_no_phone_number_id', { ...target, kind: media.kind })
    return false
  }
  try {
    await deps.enqueueMedia({ ...target, providerMediaId: media.providerMediaId, phoneNumberId: deps.phoneNumberId, kind: media.kind })
    return true
  } catch (err) {
    log('error', 'inbox.media_enqueue_failed', { ...target, kind: media.kind, error: safeErrorText(err) })
    return false
  }
}

async function recordHandoff(media: InboundMedia, target: Target, queued: boolean, deps: MediaHandoffDeps, log: InboxLogFn): Promise<void> {
  if (!deps.mediaRows) return
  try {
    await deps.mediaRows.recordHandoff(target.restaurantId, target.messageId, { ref: deps.cipher().seal(media.providerMediaId), queued })
  } catch (err) {
    log('error', 'inbox.media_handoff_record_failed', { ...target, kind: media.kind, error: safeErrorText(err) })
  }
}

/** The webhook routes only when it wins the routing claim; a lost claim means the message was routed already. */
async function claimHere(target: Target, deps: MediaHandoffDeps, log: InboxLogFn): Promise<HandoffVerdict> {
  if (!deps.mediaRows) return 'route_here'
  try {
    return (await deps.mediaRows.claimRouting(target.restaurantId, target.messageId)) ? 'route_here' : 'deferred'
  } catch (err) {
    log('error', 'inbox.media_claim_failed', { ...target, error: safeErrorText(err) })
    return 'route_here'
  }
}

/** A redelivery: left to the first delivery's job when it had one, else routed here once. */
async function duplicateVerdict(target: Target, deps: MediaHandoffDeps, log: InboxLogFn): Promise<HandoffVerdict> {
  if (!deps.mediaRows) return 'deferred'
  try {
    if (await deps.mediaRows.wasQueued(target.restaurantId, target.messageId)) return 'deferred'
  } catch (err) {
    log('error', 'inbox.media_handoff_read_failed', { ...target, error: safeErrorText(err) })
    return 'deferred'
  }
  return claimHere(target, deps, log)
}

export async function handOffInboxMedia(media: InboundMedia, target: Target & { duplicate: boolean }, deps: MediaHandoffDeps, log: InboxLogFn): Promise<HandoffVerdict> {
  const { duplicate, ...ids } = target
  if (duplicate) return duplicateVerdict(ids, deps, log)
  const queued = await tryEnqueue(media, ids, deps, log)
  await recordHandoff(media, ids, queued, deps, log)
  return queued ? 'deferred' : claimHere(ids, deps, log)
}
