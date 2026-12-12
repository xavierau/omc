import type { InboxMediaKind, StoredMediaInfo } from './inbound-media'
import type { SealedText } from './inbox-keyring'

/**
 * INBOX-003 D2–D7: the ports of the inbox media path. Every method takes the
 * restaurant id and the adapter filters by it in its query (threat R1); a
 * foreign id reads as absent.
 */

/** The `inbox-media` job (D2). `providerMediaId` lives here only: never persisted, never logged (R8). */
export interface InboxMediaJob {
  restaurantId: string
  /** The inbox_messages row id (also the storage object name). */
  messageId: string
  providerMediaId: string
  phoneNumberId: string
  kind: InboxMediaKind
}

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

/** D7 orphan sweep: every object, one page at a time. */
export interface InboxMediaObjectLister {
  listFolders(): Promise<string[]>
  listObjects(folder: string, offset: number, limit: number): Promise<InboxMediaObjectEntry[]>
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
