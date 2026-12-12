/**
 * INBOX-001 W2: what the inbox routes return. Bodies are opened here, on the
 * server, and leave only as plain strings the UI renders as React text (R8).
 * A purged body reads `purged: true`; a body that was never stored (no key at
 * ingest) or cannot be opened reads `text: null`.
 */
import type { InboxKeyring, SealedText } from '@/domain/inbox/inbox-keyring'
import type { DeliveryStatus } from '@/domain/inbox/delivery-status'
import type { ConversationChips } from '@/domain/inbox/inbox-views'
import type { WindowState } from '@/domain/inbox/reply-window'
import type { InboxCursor, InboxMessageRow } from '@/domain/ports/staff-inbox'
import type { StoredMediaInfo } from '@/domain/inbox/inbound-media'

export const LIST_PREVIEW_CHARS = 120

/**
 * INBOX-003 D5 (contract for W1b/W2): what the browser learns about a photo /
 * voice note. No path, bucket or provider id: the bytes are fetched from
 * /api/dashboard/inbox/media/<message id>, derived client-side.
 */
export interface InboxMediaDto {
  kind: 'image' | 'audio'
  status: 'pending' | 'stored' | 'failed' | 'purged'
  mime: string | null
  bytes: number | null
}

export function toMediaDto(media: StoredMediaInfo | null): InboxMediaDto | null {
  return media ? { kind: media.kind, status: media.status, mime: media.mime, bytes: media.bytes } : null
}

export interface InboxPreviewDto {
  direction: 'in' | 'out'
  automated: boolean
  type: string
  text: string | null
  purged: boolean
  templateName: string | null
  status: DeliveryStatus | null
  media: InboxMediaDto | null
}

export interface InboxConversationSummaryDto {
  id: string
  phone: string
  contactName: string | null
  memberId: string | null
  memberName: string | null
  lastMessageAt: string
  preview: InboxPreviewDto | null
  chips: ConversationChips
  /** INBOX-002 AC-1 / D5: null = unassigned; the name comes from staffNameLookup. */
  assigneeUserId: string | null
  assigneeName: string | null
  /** INBOX-002 W2 (threat R3): the viewer holds it, computed on the server from the tenant context. */
  isMine: boolean
}

export interface InboxMessageDto {
  id: string
  direction: 'in' | 'out'
  author: 'diner' | 'automated' | 'staff'
  staffName: string | null
  type: string
  text: string | null
  purged: boolean
  templateName: string | null
  sentAt: string
  status: DeliveryStatus | null
  statusError: string | null
  /** A failed staff text message: the Retry button. */
  retryable: boolean
  media: InboxMediaDto | null
}

export interface InboxThreadDto {
  conversation: {
    id: string
    phone: string
    contactName: string | null
    memberId: string | null
    memberName: string | null
    unread: number
    awaitingStaff: boolean
    handoffReason: string | null
    resolved: boolean
    window: { state: WindowState; closesAt: string | null; remainingMinutes: number }
    /** INBOX-002 AC-1 / AC-3: who may send (null = anyone; the first send claims it). */
    assigneeUserId: string | null
    assigneeName: string | null
    /** INBOX-002 W2 (threat R3): the viewer holds it, computed on the server from the tenant context. */
    isMine: boolean
  }
  /** Oldest first. */
  messages: InboxMessageDto[]
  olderCursor: string | null
}

export function openBody(keyring: InboxKeyring | null, body: SealedText | null): string | null {
  if (!keyring || !body) return null
  try {
    return keyring.open(body)
  } catch {
    return null
  }
}

function author(row: Pick<InboxMessageRow, 'kind' | 'automated'>): InboxMessageDto['author'] {
  if (row.kind === 'in') return 'diner'
  return row.automated ? 'automated' : 'staff'
}

export function toMessageDto(row: InboxMessageRow, keyring: InboxKeyring | null, names: Map<string, string>): InboxMessageDto {
  return {
    id: row.id,
    direction: row.kind,
    author: author(row),
    staffName: row.authorUserId ? (names.get(row.authorUserId) ?? null) : null,
    type: row.messageType,
    text: openBody(keyring, row.body),
    purged: row.bodyPurgedAt !== null,
    templateName: row.templateName,
    sentAt: row.sentAt,
    status: row.status,
    statusError: row.statusError,
    retryable: row.kind === 'out' && !row.automated && row.status === 'failed' && row.messageType === 'text',
    media: toMediaDto(row.media),
  }
}

/** Cursor text: "<timestamp as Postgres wrote it>~<uuid>". */
export function encodeCursor(cursor: InboxCursor): string {
  return `${cursor.at}~${cursor.id}`
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2}))~([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

/** Null for anything that is not exactly a cursor this module wrote (never passed on to SQL). */
export function decodeCursor(raw: string | null | undefined): InboxCursor | null {
  const match = typeof raw === 'string' ? CURSOR.exec(raw) : null
  return match ? { at: match[1], id: match[2].toLowerCase() } : null
}
