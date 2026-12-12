import type { InboxMediaKind, StoredMediaInfo } from './inbound-media'
import type { SealedText } from './inbox-keyring'

/**
 * INBOX-003 D2–D7: the ports of the inbox media path. Every method takes the
 * restaurant id and the adapter filters by it in its query (threat R1); a
 * foreign id reads as absent.
 */

/**
 * The `inbox-media` job (D2). `providerMediaId` is never logged (R8); the row
 * keeps it only sealed with the inbox key while the media is pending, for the
 * stale-pending sweep (W1a-fix1 F1). Null = the sweep could not recover it:
 * the job fails the media without a download and still routes the caption.
 */
export interface InboxMediaJob {
  restaurantId: string
  /** The inbox_messages row id (also the storage object name). */
  messageId: string
  providerMediaId: string | null
  phoneNumberId: string
  kind: InboxMediaKind
}

/** A job that can be downloaded: its provider media id is known. */
export type DownloadableMediaJob = InboxMediaJob & { providerMediaId: string }

/** What the job reads back from the stored row. */
export interface InboxMediaRow {
  id: string
  providerMessageId: string | null
  phoneE164: string
  caption: SealedText | null
  media: StoredMediaInfo
  keyId: string | null
  /** True once the routing port was called for this message (R11). */
  routed: boolean
}

export interface StoredMediaResult {
  mime: string
  bytes: number
  keyId: string
}

export interface InboxMediaRows {
  findForJob(restaurantId: string, messageId: string): Promise<InboxMediaRow | null>
  /** pending/failed → stored; false when the row was not in such a state. */
  markStored(restaurantId: string, messageId: string, result: StoredMediaResult): Promise<boolean>
  /** pending → failed; false when the row was not pending. */
  markFailed(restaurantId: string, messageId: string): Promise<boolean>
  /** Compare-and-set on the routing marker: true for exactly one caller per message (R11). */
  claimRouting(restaurantId: string, messageId: string): Promise<boolean>
  /** Undo this job's claim after a routing error it will retry (F4). */
  releaseRouting(restaurantId: string, messageId: string): Promise<void>
}

/** What the webhook recorded about the hand-off of one pending media row (F1). */
export interface MediaHandoff {
  /** The provider media id sealed with the inbox key; null with no key. */
  ref: SealedText | null
  /** True when the media job was handed to the queue. */
  queued: boolean
}

/** D2, webhook side (F1): the hand-off record, the queued marker a retry reads, and the routing claim. */
export interface InboxMediaHandoffRows {
  /** Only while the row is pending; a row the job already finished is left as it is. */
  recordHandoff(restaurantId: string, messageId: string, handoff: MediaHandoff): Promise<void>
  /** Whether an earlier delivery of this message handed its job to the queue. */
  wasQueued(restaurantId: string, messageId: string): Promise<boolean>
  claimRouting(restaurantId: string, messageId: string): Promise<boolean>
}

/** A media row still pending after the sweep's minimum age (F1 backstop). */
export interface StalePendingMedia {
  restaurantId: string
  messageId: string
  kind: InboxMediaKind
  ref: SealedText | null
  /** The restaurant's sending number; null when it has none. */
  phoneNumberId: string | null
  createdAt: string
}

export interface InboxMediaStaleRows {
  /** Pending media rows older than `minAgeMs` (and younger than the sweep's horizon), oldest first. */
  listStalePending(minAgeMs: number, limit: number): Promise<StalePendingMedia[]>
}

/** The private bucket (service role only). Paths are always inboxMediaPath(); bytes are sealed. */
export interface InboxMediaObjects {
  put(path: string, sealed: Uint8Array): Promise<void>
  /** Null when there is no such object. */
  get(path: string): Promise<Uint8Array | null>
  /** Number of objects removed. */
  remove(paths: readonly string[]): Promise<number>
}

export interface InboxMediaObjectEntry {
  path: string
  createdAt: string
}

/** One Storage list page: the kept entries, and how many the raw page held (paging stops on `listed`, F6). */
export interface ListedPage<T> {
  items: T[]
  listed: number
}

/** D7 orphan sweep: every folder and object, one page at a time. */
export interface InboxMediaObjectLister {
  listFolders(offset: number, limit: number): Promise<ListedPage<string>>
  listObjects(folder: string, offset: number, limit: number): Promise<ListedPage<InboxMediaObjectEntry>>
}

/** The provider (Kapso) side of a download: metadata, then the raw response (D3). */
export interface InboxMediaSource {
  info(providerMediaId: string, phoneNumberId: string): Promise<{ fileSize: number | null; mimeType: string | null }>
  open(providerMediaId: string, phoneNumberId: string): Promise<Response>
}

/** D5: the media route's scoped lookup. */
export interface ServableMedia {
  status: StoredMediaInfo['status']
  mime: string | null
  keyId: string | null
}

export interface InboxMediaReader {
  findServable(restaurantId: string, messageId: string): Promise<ServableMedia | null>
}

/** D7: the rows the prune purges, and which of a folder's objects still have a stored row. */
export interface InboxMediaRetention {
  /** Stored media rows sent before the cutoff (bounded page). */
  dueForPurge(bodyDays: number, limit: number): Promise<Array<{ restaurantId: string; messageId: string }>>
  storedIds(restaurantId: string, messageIds: readonly string[]): Promise<Set<string>>
}

/** `<restaurant_id>/<message_id>`: derived, never client-supplied. */
export function inboxMediaPath(restaurantId: string, messageId: string): string {
  return `${restaurantId}/${messageId}`
}
