/**
 * MEM-005: the history streams. One stream = one item kind read from one
 * timestamp column of one table (a booking row feeds five streams), so each
 * can be paged with its own ORDER BY ts DESC, id DESC. Filters are data: the
 * repository turns them into PostgREST filters, and `accepts` evaluates the
 * same data in memory (tests), so the two cannot drift.
 *
 * Every query is also scoped by restaurant_id and by the member (consent:
 * member_id OR the member's phone, since consent_records keeps the phone as
 * the durable identity). booking.* events carry member_id NULL, so bookings
 * come from booking_requests; receipts, points, redeem, pos_* and stamps come
 * from events only.
 */
import type { HistoryItem, HistoryKind } from '@/domain/entities/member-history'
import { STAFF_HIDDEN_STATUSES } from '@/domain/entities/booking-request'
import {
  toBookingDecidedItem,
  toBookingItem,
  toConsentGrantedItem,
  toConsentRevokedItem,
  toCouponIssuedItem,
  toEventItem,
  toMessageItem,
  type Row,
} from './member-history-mappers'

export interface StreamFilter {
  column: string
  /** not_prefix: the value starts with none of `values` (literal prefixes, no wildcards). */
  op: 'is_null' | 'in' | 'not_in' | 'not_prefix'
  values?: readonly string[]
}

export interface HistoryStream {
  kind: HistoryKind
  table: 'events' | 'whatsapp_messages' | 'consent_records' | 'booking_requests' | 'coupons'
  /** Ordered on, and filtered NOT NULL. */
  ts: string
  columns: readonly string[]
  embed?: 'campaigns(name)'
  scope: 'member' | 'member_or_phone'
  filters: readonly StreamFilter[]
  accepts(row: Row): boolean
  map(row: Row): HistoryItem
}

function matches(row: Row, f: StreamFilter): boolean {
  const v = row[f.column]
  if (f.op === 'is_null') return v === null || v === undefined
  if (f.op === 'not_prefix') return !(f.values ?? []).some((p) => String(v).startsWith(p))
  const hit = (f.values ?? []).includes(String(v))
  return f.op === 'in' ? hit : !hit
}

function stream(s: Omit<HistoryStream, 'accepts'>): HistoryStream {
  return { ...s, accepts: (row) => row[s.ts] != null && s.filters.every((f) => matches(row, f)) }
}

const EVENT_COLUMNS = ['type', 'data_json', 'created_at'] as const
const MESSAGE_COLUMNS = ['direction', 'category', 'template_name', 'status', 'error_code', 'queued_at', 'sent_at', 'delivered_at', 'read_at', 'failed_at'] as const
const CONSENT_COLUMNS = ['category', 'source', 'consent_grade', 'status', 'captured_at', 'granted_at', 'revoked_at'] as const
const BOOKING_COLUMNS = ['booking_date', 'booking_time', 'party_size', 'status', 'created_at', 'decided_at', 'cancelled_at', 'no_show_marked_at', 'checked_in_at'] as const

/** As the member panel's booking list (BOOK-003 R41, BOOK-014): never unverified, lapsed or deposit holds. */
const HIDDEN_BOOKINGS: StreamFilter = { column: 'status', op: 'not_in', values: [...STAFF_HIDDEN_STATUSES, 'awaiting_deposit'] }

const booking = (kind: HistoryKind, ts: string, map: (row: Row) => HistoryItem) =>
  stream({ kind, table: 'booking_requests', ts, columns: BOOKING_COLUMNS, scope: 'member', filters: [HIDDEN_BOOKINGS], map })

/**
 * Sources a consent row can carry when it is written pending (ConsentRecord.markPending).
 * The prompt: optin-prompt.ts (inbound_first_<wamid>) and my-card-handler.ts
 * (my_card_<member id>) into prompt-marketing-optin.ts insertPending. The partner API:
 * consent-record-repository.ts applyPartnerAssertedConsent writes partner_api rows
 * opted_in OR pending, so an opted_out partner_api row without granted_at proves nothing.
 */
export const PENDING_CONSENT_SOURCES = { prefixes: ['inbound_first_', 'my_card_'], exact: ['partner_api'] } as const

/** A grant dated at captured_at: the row was opted in when written. */
const capturedGrant = (filters: readonly StreamFilter[]) =>
  stream({
    kind: 'consent_granted',
    table: 'consent_records',
    ts: 'captured_at',
    columns: CONSENT_COLUMNS,
    scope: 'member_or_phone',
    filters: [{ column: 'granted_at', op: 'is_null' }, ...filters],
    map: toConsentGrantedItem('captured_at'),
  })

export const HISTORY_STREAMS: readonly HistoryStream[] = [
  stream({ kind: 'event', table: 'events', ts: 'created_at', columns: EVENT_COLUMNS, scope: 'member', filters: [], map: toEventItem }),
  stream({ kind: 'message', table: 'whatsapp_messages', ts: 'queued_at', columns: MESSAGE_COLUMNS, embed: 'campaigns(name)', scope: 'member', filters: [], map: toMessageItem }),
  // A pending row promoted to opted_in carries granted_at (upgradeToOptedIn and its RPC are the only writers of it).
  stream({ kind: 'consent_granted', table: 'consent_records', ts: 'granted_at', columns: CONSENT_COLUMNS, scope: 'member_or_phone', filters: [], map: toConsentGrantedItem('granted_at') }),
  // No granted_at but opted_in: only a row written opted_in has that state.
  capturedGrant([{ column: 'status', op: 'in', values: ['opted_in'] }]),
  // No granted_at and opted_out: a grant only if the row cannot have been written pending.
  capturedGrant([
    { column: 'status', op: 'in', values: ['opted_out'] },
    { column: 'source', op: 'not_prefix', values: PENDING_CONSENT_SOURCES.prefixes },
    { column: 'source', op: 'not_in', values: PENDING_CONSENT_SOURCES.exact },
  ]),
  stream({ kind: 'consent_revoked', table: 'consent_records', ts: 'revoked_at', columns: CONSENT_COLUMNS, scope: 'member_or_phone', filters: [], map: toConsentRevokedItem }),
  booking('booking_created', 'created_at', toBookingItem('booking_created', 'created_at')),
  booking('booking_decided', 'decided_at', toBookingDecidedItem),
  booking('booking_cancelled', 'cancelled_at', toBookingItem('booking_cancelled', 'cancelled_at')),
  booking('booking_no_show', 'no_show_marked_at', toBookingItem('booking_no_show', 'no_show_marked_at')),
  booking('booking_checked_in', 'checked_in_at', toBookingItem('booking_checked_in', 'checked_in_at')),
  stream({ kind: 'coupon_issued', table: 'coupons', ts: 'created_at', columns: ['type', 'title', 'created_at'], embed: 'campaigns(name)', scope: 'member', filters: [], map: toCouponIssuedItem }),
]
