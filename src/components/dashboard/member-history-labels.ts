/**
 * MEM-005: what each history item says, as message keys + values under the
 * `memberHistory` namespace. Pure, so the wording rules are tested without a
 * DOM. An event type gets its label from `memberHistory.event.<type>` (dots
 * become underscores: next-intl reads a dot as nesting); a type with no label
 * falls back to the generic line with the raw type, so a new event type only
 * needs its two messages.
 */
import type { HistoryEventItem, HistoryItem, HistoryMessageItem } from '@/domain/entities/member-history'

export interface HistoryMsg {
  key: string
  /** A value that is itself a message is translated first. */
  values?: Record<string, string | number | HistoryMsg>
  /** Shown as-is when `key` has no message (a value the code does not know yet). */
  raw?: string
}

/** A message for a stored vocabulary value (category, coupon type, ...), raw when unlabelled. */
const vocab = (group: string, value: string): HistoryMsg => ({ key: `${group}.${value.replace(/[^a-zA-Z0-9]/g, '_')}`, raw: value })

export interface HistoryLine {
  title: HistoryMsg
  /** Used when `title.key` has no message (an unlabelled event type). */
  fallback?: HistoryMsg
  details: HistoryMsg[]
}

/** Booking dates arrive as YYYY-MM-DD; the component formats them. */
export interface HistoryFormat {
  bookingDate(date: string): string
  time(iso: string): string
}

export function eventLabelKey(eventType: string): string {
  return vocab('event', eventType).key
}

const MONEY_AMOUNT = new Set(['receipt', 'pos_transaction', 'pos_refund'])

function eventDetails(item: HistoryEventItem): HistoryMsg[] {
  const d = item.detail
  const out: HistoryMsg[] = []
  if (d.amount !== undefined && MONEY_AMOUNT.has(item.eventType)) out.push({ key: 'detail.money', values: { amount: d.amount } })
  else if (d.amount !== undefined && item.eventType === 'points') {
    out.push({ key: 'detail.points', values: { amount: d.amount > 0 ? `+${d.amount}` : String(d.amount) } })
  }
  if (d.couponCode) out.push({ key: 'detail.code', values: { code: d.couponCode } })
  if (d.source) out.push({ key: 'detail.source', values: { source: d.source } })
  return out
}

function messageLine(item: HistoryMessageItem, f: HistoryFormat): HistoryLine {
  const details: HistoryMsg[] = []
  if (item.campaignName) details.push({ key: 'detail.campaign', values: { name: item.campaignName } })
  if (item.templateName) details.push({ key: 'detail.template', values: { name: item.templateName } })
  const status = vocab('messageStatus', item.status)
  details.push(item.statusAt ? { key: 'detail.statusAt', values: { status, time: f.time(item.statusAt) } } : { key: 'detail.status', values: { status } })
  if (item.errorCode) details.push({ key: 'detail.errorCode', values: { code: item.errorCode } })
  return { title: { key: item.direction === 'inbound' ? 'kind.messageInbound' : 'kind.messageOutbound' }, details }
}

function bookingDetail(item: Extract<HistoryItem, { bookingDate: string }>, f: HistoryFormat): HistoryMsg {
  return { key: 'detail.booking', values: { date: f.bookingDate(item.bookingDate), time: item.bookingTime, count: item.partySize } }
}

export function describeHistoryItem(item: HistoryItem, f: HistoryFormat): HistoryLine {
  switch (item.kind) {
    case 'event':
      return {
        title: { key: eventLabelKey(item.eventType) },
        fallback: { key: 'event.unknown', values: { type: item.eventType } },
        details: eventDetails(item),
      }
    case 'message':
      return messageLine(item, f)
    case 'consent_granted':
      return {
        title: { key: 'kind.consentGranted', values: { category: vocab('consentCategory', item.category) } },
        details: [{ key: 'detail.consentSource', values: { source: item.source, grade: vocab('consentGrade', item.grade) } }],
      }
    case 'consent_revoked':
      return {
        title: { key: 'kind.consentRevoked', values: { category: vocab('consentCategory', item.category) } },
        details: [{ key: 'detail.source', values: { source: item.source } }],
      }
    case 'booking_decided':
      return { title: { key: item.outcome === 'declined' ? 'kind.bookingDeclined' : 'kind.bookingConfirmed' }, details: [bookingDetail(item, f)] }
    case 'booking_created':
    case 'booking_cancelled':
    case 'booking_no_show':
    case 'booking_checked_in':
      return { title: { key: `kind.${item.kind}` }, details: [bookingDetail(item, f)] }
    case 'coupon_issued': {
      const details: HistoryMsg[] = [{ key: 'detail.couponType', values: { type: vocab('couponType', item.couponType) } }]
      if (item.campaignName) details.push({ key: 'detail.campaign', values: { name: item.campaignName } })
      return { title: item.title ? { key: 'kind.couponIssuedTitled', values: { title: item.title } } : { key: 'kind.couponIssued' }, details }
    }
  }
}
