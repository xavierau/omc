'use client'

/** MEM-005: one line of the member's History: icon, what happened, its details and the Hong Kong time. */
import { useLocale, useTranslations } from 'next-intl'
import {
  Activity,
  CalendarCheck,
  CalendarPlus,
  CalendarX,
  MessageCircle,
  ShieldCheck,
  ShieldOff,
  Ticket,
  type LucideIcon,
} from 'lucide-react'
import type { HistoryItem, HistoryKind } from '@/domain/entities/member-history'
import { describeHistoryItem, type HistoryFormat, type HistoryMsg } from './member-history-labels'
import { formatDate } from './bookings/booking-dates'
import { formatHistoryTime } from './member-history-time'

const ICONS: Record<HistoryKind, LucideIcon> = {
  event: Activity,
  message: MessageCircle,
  consent_granted: ShieldCheck,
  consent_revoked: ShieldOff,
  booking_created: CalendarPlus,
  booking_decided: CalendarCheck,
  booking_checked_in: CalendarCheck,
  booking_cancelled: CalendarX,
  booking_no_show: CalendarX,
  coupon_issued: Ticket,
}

const BOOKING_DATE = { day: 'numeric', month: 'short', year: 'numeric' } as const

type T = ReturnType<typeof useTranslations<'memberHistory'>>

/** Translates a message whose values may be messages; an unknown key shows its raw value. */
function say(t: T, msg: HistoryMsg): string {
  const key = msg.key as Parameters<T>[0]
  if (!t.has(key)) return msg.raw ?? msg.key
  const values = Object.fromEntries(
    Object.entries(msg.values ?? {}).map(([k, v]) => [k, typeof v === 'object' ? say(t, v) : v])
  )
  return t(key, values)
}

export function MemberHistoryItemRow({ item }: { item: HistoryItem }) {
  const t = useTranslations('memberHistory')
  const locale = useLocale()
  const format: HistoryFormat = {
    bookingDate: (d) => formatDate(d, locale, BOOKING_DATE),
    time: (iso) => formatHistoryTime(iso, locale),
  }
  const line = describeHistoryItem(item, format)
  const title = t.has(line.title.key as Parameters<T>[0]) || !line.fallback ? say(t, line.title) : say(t, line.fallback)
  const Icon = ICONS[item.kind]
  return (
    <li className="flex gap-3 text-sm" data-testid={`member-history-item-${item.kind}-${item.id}`}>
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
          <p className="min-w-0 font-medium">{title}</p>
          <time dateTime={item.at} className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {formatHistoryTime(item.at, locale)}
          </time>
        </div>
        {line.details.length > 0 ? (
          <p className="text-xs text-muted-foreground break-words">{line.details.map((d) => say(t, d)).join(' · ')}</p>
        ) : null}
      </div>
    </li>
  )
}
