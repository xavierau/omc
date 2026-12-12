/**
 * MEM-005: source row → history item, one function per stream. Rows come
 * from PostgREST (shapes as selected in member-history-streams.ts). Only the
 * fields the panel shows leave the server: no message bodies, no raw
 * data_json, no phone numbers.
 */
import {
  furthestMessageStatus,
  type HistoryBookingFacts,
  type HistoryEventDetail,
  type HistoryItem,
  type MessageStatus,
} from '@/domain/entities/member-history'
import { canonicalTimestamp } from '@/domain/services/member-history-page'

export type Row = Record<string, unknown>

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** A timestamp column the stream filtered NOT NULL; a malformed value is a schema drift worth failing on. */
export function tsOf(row: Row, column: string): string {
  const at = canonicalTimestamp(String(row[column] ?? ''))
  if (!at) throw new Error(`member history: bad timestamp in ${column}`)
  return at
}

const tsOrNull = (v: unknown) => (typeof v === 'string' ? canonicalTimestamp(v) : null)

function campaignName(row: Row): string | null {
  const c = row.campaigns as { name?: unknown } | null | undefined
  return str(c?.name)
}

function eventDetail(data: unknown): HistoryEventDetail {
  const d = (data && typeof data === 'object' ? data : {}) as Row
  const out: HistoryEventDetail = {}
  if (typeof d.amount === 'number') out.amount = d.amount
  if (typeof d.coupon_code === 'string') out.couponCode = d.coupon_code
  if (typeof d.source === 'string') out.source = d.source
  if (typeof d.reason === 'string') out.reason = d.reason
  return out
}

export function toEventItem(row: Row): HistoryItem {
  return { kind: 'event', id: String(row.id), at: tsOf(row, 'created_at'), eventType: String(row.type), detail: eventDetail(row.data_json) }
}

export function toMessageItem(row: Row): HistoryItem {
  const furthest = furthestMessageStatus({
    status: row.status as MessageStatus,
    sentAt: str(row.sent_at),
    deliveredAt: str(row.delivered_at),
    readAt: str(row.read_at),
    failedAt: str(row.failed_at),
  })
  return {
    kind: 'message',
    id: String(row.id),
    at: tsOf(row, 'queued_at'),
    direction: row.direction === 'inbound' ? 'inbound' : 'outbound',
    category: String(row.category),
    templateName: str(row.template_name),
    campaignName: campaignName(row),
    status: furthest.status,
    statusAt: tsOrNull(furthest.at),
    errorCode: furthest.status === 'failed' ? str(row.error_code) : null,
  }
}

/** `column` is granted_at for a promoted pending row, captured_at for one granted when captured. */
export function toConsentGrantedItem(column: 'granted_at' | 'captured_at') {
  return (row: Row): HistoryItem => ({
    kind: 'consent_granted',
    id: String(row.id),
    at: tsOf(row, column),
    category: String(row.category),
    source: String(row.source),
    grade: String(row.consent_grade),
  })
}

export function toConsentRevokedItem(row: Row): HistoryItem {
  // No source: it names how the row was granted, and the stop channel is not stored.
  return { kind: 'consent_revoked', id: String(row.id), at: tsOf(row, 'revoked_at'), category: String(row.category) }
}

function bookingFacts(row: Row): HistoryBookingFacts {
  return { bookingDate: String(row.booking_date), bookingTime: String(row.booking_time).slice(0, 5), partySize: Number(row.party_size) }
}

type BookingStepKind = 'booking_created' | 'booking_cancelled' | 'booking_no_show' | 'booking_checked_in'

export function toBookingItem(kind: BookingStepKind, column: string) {
  return (row: Row): HistoryItem => ({ kind, id: String(row.id), at: tsOf(row, column), ...bookingFacts(row) })
}

/** decided_at is set by confirm or decline; a row now no_show, cancelled or checked in was confirmed first. */
export function toBookingDecidedItem(row: Row): HistoryItem {
  const outcome = row.status === 'declined' ? 'declined' : 'confirmed'
  return { kind: 'booking_decided', id: String(row.id), at: tsOf(row, 'decided_at'), outcome, ...bookingFacts(row) }
}

export function toCouponIssuedItem(row: Row): HistoryItem {
  return {
    kind: 'coupon_issued',
    id: String(row.id),
    at: tsOf(row, 'created_at'),
    couponType: String(row.type),
    title: str(row.title),
    campaignName: campaignName(row),
  }
}
