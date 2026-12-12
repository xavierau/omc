/**
 * INBOX-003 D2 / threat R4, R8: the media half of one inbound WhatsApp message,
 * read from the payload's own typed fields (`image` / `audio`: id, mime_type,
 * caption, voice). Never a URL: `link`, `url` and Kapso's `media_url` are
 * ignored, so nothing from the payload is ever fetched (R4).
 *
 * `providerMediaId` is a short-lived Kapso handle. It travels in the media
 * job's data and is never logged (R8); the row keeps it only sealed with the
 * inbox key while the media is pending (W1a-fix1 F1, the stale-pending sweep).
 */
export type InboxMediaKind = 'image' | 'audio'
export type InboxMediaStatus = 'pending' | 'stored' | 'failed' | 'purged'

export interface InboundMedia {
  readonly kind: InboxMediaKind
  readonly providerMediaId: string
  /** The payload's mime type, lowercased, parameters dropped ("audio/ogg; codecs=opus" → "audio/ogg"); null when absent. */
  readonly declaredMime: string | null
  readonly caption: string | null
  readonly voice: boolean
}

/** What a stored inbox message says about its media (columns of migration 118). */
export interface StoredMediaInfo {
  readonly kind: InboxMediaKind
  readonly status: InboxMediaStatus
  readonly mime: string | null
  readonly bytes: number | null
}

type Obj = Record<string, unknown>

const KINDS: readonly InboxMediaKind[] = ['image', 'audio']
const STATUSES: readonly InboxMediaStatus[] = ['pending', 'stored', 'failed', 'purged']

function obj(value: unknown): Obj | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

export function isInboxMediaKind(value: unknown): value is InboxMediaKind {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value)
}

export function isInboxMediaStatus(value: unknown): value is InboxMediaStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

/** "Image/JPEG; foo=bar" → "image/jpeg"; null for anything that is not type/subtype. */
export function baseMime(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const base = value.split(';')[0]?.trim().toLowerCase() ?? ''
  return /^[a-z]+\/[a-z0-9.+-]+$/.test(base) ? base : null
}

/** The media of a message whose type is image or audio; null for every other type or without a media id. */
export function inboundMediaOf(type: string, message: Obj): InboundMedia | null {
  if (!isInboxMediaKind(type)) return null
  const part = obj(message[type])
  const providerMediaId = text(part?.id)
  if (!part || !providerMediaId) return null
  return {
    kind: type,
    providerMediaId,
    declaredMime: baseMime(part.mime_type ?? part.mimeType),
    caption: type === 'image' ? text(part.caption) : null,
    voice: part.voice === true,
  }
}

/** The DTO / port shape from the stored columns; null when the message has no media. */
export function storedMediaInfo(kind: unknown, status: unknown, mime: unknown, bytes: unknown): StoredMediaInfo | null {
  if (!isInboxMediaKind(kind) || !isInboxMediaStatus(status)) return null
  return {
    kind,
    status,
    mime: typeof mime === 'string' ? mime : null,
    bytes: typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : null,
  }
}
