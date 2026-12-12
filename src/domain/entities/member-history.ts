/**
 * MEM-005: one member's history for the member panel, read from the stores
 * that already exist (events, whatsapp_messages, consent_records,
 * booking_requests, coupons). Nothing here is stored: items are built at read
 * time. One source row can give several items (a booking is created, then
 * decided, then checked in), so each item kind reads from exactly one
 * timestamp column and the (kind, id) pair is unique per item.
 */

/** Sorted by plain string order: the cursor compares kinds this way. */
export const HISTORY_KINDS = [
  'booking_cancelled',
  'booking_checked_in',
  'booking_created',
  'booking_decided',
  'booking_no_show',
  'consent_granted',
  'consent_revoked',
  'coupon_issued',
  'event',
  'message',
] as const

export type HistoryKind = (typeof HISTORY_KINDS)[number]

export const MEMBER_HISTORY_DEFAULT_LIMIT = 50
export const MEMBER_HISTORY_MAX_LIMIT = 100

/** Position after the last item of a page: items strictly older than (at, kind, id) come next. */
export interface HistoryCursor {
  /** Canonical UTC timestamp with microseconds: 2026-12-12T03:04:05.123456Z */
  at: string
  kind: HistoryKind
  id: string
}

interface ItemBase<K extends HistoryKind> {
  kind: K
  /** The source row id (unique together with kind). */
  id: string
  /** Canonical UTC timestamp with microseconds (see HistoryCursor.at). */
  at: string
}

/** Event details the panel may show; nothing else from data_json leaves the server. */
export interface HistoryEventDetail {
  amount?: number
  couponCode?: string
  source?: string
  reason?: string
}

export interface HistoryEventItem extends ItemBase<'event'> {
  /** The raw events.type; types without a label render generically. */
  eventType: string
  detail: HistoryEventDetail
}

export type MessageStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed'

export interface HistoryMessageItem extends ItemBase<'message'> {
  direction: 'outbound' | 'inbound'
  category: string
  templateName: string | null
  campaignName: string | null
  /** The furthest status the message reached, and when. */
  status: MessageStatus
  statusAt: string | null
  errorCode: string | null
}

export interface HistoryConsentGrantedItem extends ItemBase<'consent_granted'> {
  category: string
  source: string
  grade: string
}

/** No source: consent_records.source is the grant's source; the stop channel is not stored. */
export interface HistoryConsentRevokedItem extends ItemBase<'consent_revoked'> {
  category: string
}

export interface HistoryBookingFacts {
  bookingDate: string
  /** HH:MM */
  bookingTime: string
  partySize: number
}

type BookingKind = 'booking_created' | 'booking_cancelled' | 'booking_no_show' | 'booking_checked_in'

export interface HistoryBookingItem extends ItemBase<BookingKind>, HistoryBookingFacts {}

export interface HistoryBookingDecidedItem extends ItemBase<'booking_decided'>, HistoryBookingFacts {
  outcome: 'confirmed' | 'declined'
}

export interface HistoryCouponIssuedItem extends ItemBase<'coupon_issued'> {
  couponType: string
  title: string | null
  campaignName: string | null
}

export type HistoryItem =
  | HistoryEventItem
  | HistoryMessageItem
  | HistoryConsentGrantedItem
  | HistoryConsentRevokedItem
  | HistoryBookingItem
  | HistoryBookingDecidedItem
  | HistoryCouponIssuedItem

export interface MemberHistoryPage {
  items: HistoryItem[]
  /** Opaque string for ?before=; null on the last page. */
  nextCursor: string | null
}

export interface MessageStatusFacts {
  status: MessageStatus
  sentAt: string | null
  deliveredAt: string | null
  readAt: string | null
  failedAt: string | null
}

/**
 * The status column is the furthest state reached (the state machine only
 * moves forward; failed is terminal), paired with that state's timestamp.
 */
export function furthestMessageStatus(m: MessageStatusFacts): { status: MessageStatus; at: string | null } {
  const at: Record<MessageStatus, string | null> = {
    queued: null,
    sent: m.sentAt,
    delivered: m.deliveredAt,
    read: m.readAt,
    failed: m.failedAt,
  }
  return { status: m.status, at: at[m.status] }
}
