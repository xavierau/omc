'use client'

/**
 * BOOK-022 (spec AC-4–AC-7, UI Feedback States): the calendar's Day view.
 * A time axis down the side; the day's meal periods (that day's booking hours,
 * special dates included, from the capacity API) as labelled bands with a line
 * at each slot time; hours outside every period collapsed to a thin gap unless
 * a booking falls there. Each counted booking is a block from its time to time
 * + dining time (one slot under 不限) with name, party, status and table;
 * overlapping blocks sit side by side. Clicking a block opens the booking's
 * detail row with its actions (and its Table control). Cancelled, declined and
 * no-show bookings show only with "Show cancelled"; lapsed never (not listed).
 * Each band shows the capacity view's numbers: the period's guests (of its
 * meal limit) and, with a per-slot limit, each slot's count by its time.
 */
import { useMemo, useRef, useState, type RefObject } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { BookingList, type BookingActionProps } from '@/components/dashboard/booking-list'
import type { BookingItem } from '@/hooks/use-bookings'
import type { CapacityPeriod } from '@/domain/services/booking-capacity'
import { formatDate } from './booking-dates'
import { bookingsOn } from './booking-groups'
import { DaySummaryLine } from './calendar-day-panel'
import { CHIP_TONE } from './calendar-month-grid'
import { capacityTestKey, type CapacityDayView } from './use-booking-capacity'
import { useStaffBookingActions } from './use-staff-booking'
import { dayLayout, GAP_PX, HEADER_PX, type BlockBox, type DayLayout } from './day-view-layout'
import { DEFAULT_SLOT_MINUTES } from '@/domain/services/booking-table'

const HIDDEN_UNLESS_SHOWN: ReadonlySet<BookingItem['status']> = new Set(['cancelled', 'declined', 'no_show'])

export interface BookingsDayViewProps extends BookingActionProps {
  date: string
  /** The loaded bookings (the date's, or more; the view keeps the date's). */
  bookings: BookingItem[]
  /** The capacity API's day: the bands, totals, dining time and slot length (null while it loads or when it failed). */
  capacity: CapacityDayView | null
  /** The capacity read for this date failed: the error with Retry, as the other calendar views (review finding 3). */
  capacityFailed?: boolean
  onRetry?: () => void
  /** BOOK-014 W4: the date's guests in diners' deposit holds, in the summary line as the Calendar counts them. */
  heldGuests?: number
  isPhone: boolean
}

function PeriodHeader({ period, top }: { period: CapacityPeriod; top: number }) {
  const t = useTranslations('bookings.capacity')
  const name = period.label ?? `${period.first}–${period.last}`
  const range = period.label ? `${period.first}–${period.last}` : null
  return (
    <div
      data-testid={`bookings-day-period-${capacityTestKey(period.key)}`}
      className="absolute inset-x-0 flex items-center gap-2 border-t border-border bg-muted px-2 text-sm"
      style={{ top, height: HEADER_PX }}
    >
      <span className="truncate font-semibold text-foreground">{name}</span>
      {range ? <span className="hidden whitespace-nowrap text-xs tabular-nums text-muted-foreground sm:inline">{range}</span> : null}
      <span data-testid={`bookings-day-period-${capacityTestKey(period.key)}-guests`} className="whitespace-nowrap text-xs font-medium tabular-nums text-muted-foreground">
        {period.limit === null ? t('guests', { guests: period.guests }) : t('guestsOf', { guests: period.guests, limit: period.limit })}
      </span>
    </div>
  )
}

function Block({ booking, box, selected, onOpen }: { booking: BookingItem; box: BlockBox; selected: boolean; onOpen: () => void }) {
  const t = useTranslations('bookings')
  const tt = useTranslations('bookings.table')
  const status = t(`status.${booking.status}`)
  const party = t('pax', { count: booking.partySize })
  const label = [booking.bookingTime, booking.name ?? '', party, status, booking.tableLabel ? `${tt('label')} ${booking.tableLabel}` : ''].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      aria-pressed={selected}
      title={label}
      data-testid={`bookings-day-block-${booking.id}`}
      data-status={booking.status}
      className="absolute cursor-pointer overflow-hidden rounded-md bg-card p-px text-left focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-ring"
      style={{ top: box.top + 1, height: box.height - 2, left: `calc(${box.left * 100}% + 2px)`, width: `calc(${box.width * 100}% - 4px)` }}
    >
      <span className={cn(
        'flex h-full min-w-0 flex-col gap-0.5 rounded-[5px] border border-border/60 px-1.5 py-1 text-xs leading-tight',
        CHIP_TONE[booking.status],
        selected && 'ring-2 ring-primary ring-inset'
      )}>
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="shrink-0 font-semibold tabular-nums">{booking.bookingTime}</span>
          <span className="truncate font-semibold">{booking.name}</span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 opacity-90">
          <span className="max-w-full truncate">{party}</span>
          <span className="max-w-full truncate">{status}</span>
          {booking.tableLabel ? (
            <span data-testid={`bookings-day-block-${booking.id}-table`} className="max-w-full truncate rounded bg-card/80 px-1 font-semibold text-foreground">
              {tt('label')} {booking.tableLabel}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  )
}

/** The left axis: slot times (with each slot's count where a per-slot limit is set) and hour marks outside the periods. */
function Axis({ layout, periods }: { layout: DayLayout; periods: CapacityPeriod[] }) {
  const t = useTranslations('bookings.capacity')
  const slots = new Map(periods.flatMap((p) => p.slots.map((s) => [`${p.key}|${s.time}`, s] as const)))
  return (
    <>
      {layout.slotLines.map((l) => {
        const slot = slots.get(`${l.periodKey}|${l.time}`)
        return (
          <div key={`${l.periodKey}-${l.time}`} className="absolute left-0 w-14 -translate-y-1/2 pr-2 text-right" style={{ top: l.top }}>
            <span className="block text-xs font-medium tabular-nums text-foreground">{l.time}</span>
            {slot && slot.limit !== null ? (
              <span data-testid={`bookings-day-slot-${capacityTestKey(l.time)}-guests`} className="block text-[11px] tabular-nums text-muted-foreground">
                {t('slotOf', { guests: slot.guests, limit: slot.limit })}
              </span>
            ) : null}
          </div>
        )
      })}
      {layout.hourMarks.map((m) => (
        <span key={`h-${m.time}`} className="absolute left-0 w-14 -translate-y-1/2 pr-2 text-right text-xs tabular-nums text-muted-foreground" style={{ top: m.top }}>
          {m.time}
        </span>
      ))}
    </>
  )
}

/** A block is never narrower than this; more side-by-side blocks than fit scroll sideways (the axis stays). */
const MIN_BLOCK_PX = 72

function Timeline({ layout, periods, bookings, selectedId, onOpen }: {
  layout: DayLayout
  periods: CapacityPeriod[]
  bookings: Map<string, BookingItem>
  selectedId: string | null
  onOpen: (id: string) => void
}) {
  const byKey = new Map(periods.map((p) => [p.key, p]))
  return (
    <div data-testid="bookings-day-timeline" className="flex py-3" style={{ minHeight: layout.height + 24 }}>
      <div className="relative w-14 shrink-0" style={{ height: layout.height }}>
        <Axis layout={layout} periods={periods} />
      </div>
      <div data-testid="bookings-day-scroll" className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden pr-2">
        <div className="relative" style={{ height: layout.height, minWidth: layout.columns * MIN_BLOCK_PX }}>
          {layout.bands.map((b) => (
            <div key={b.key} aria-hidden className="absolute inset-x-0 rounded-b-md bg-muted/30" style={{ top: b.top, height: b.height }} />
          ))}
          {layout.slotLines.map((l) => (
            <div key={`line-${l.periodKey}-${l.time}`} aria-hidden className="absolute inset-x-0 border-t border-dashed border-border/70" style={{ top: l.top }} />
          ))}
          {layout.hourMarks.map((m) => (
            <div key={`hline-${m.time}`} aria-hidden className="absolute inset-x-0 border-t border-dotted border-border/50" style={{ top: m.top }} />
          ))}
          {layout.gaps.map((g) => (
            <div key={`gap-${g.top}`} data-testid="bookings-day-gap" aria-hidden className="absolute inset-x-0 flex items-center" style={{ top: g.top, height: GAP_PX }}>
              <span className="w-full border-t-2 border-dotted border-border" />
            </div>
          ))}
          {/* Headers under the blocks (review finding 4): a block crossing a period start stays whole and clickable. */}
          {layout.bands.map((b) => {
            const period = byKey.get(b.key)
            return period ? <PeriodHeader key={`h-${b.key}`} period={period} top={b.headerTop} /> : null
          })}
          {layout.blocks.map((box) => {
            const booking = bookings.get(box.id)
            return booking ? <Block key={box.id} booking={booking} box={box} selected={selectedId === box.id} onOpen={() => onOpen(box.id)} /> : null
          })}
        </div>
      </div>
    </div>
  )
}

function Detail({ booking, onClose, actions, detailRef }: {
  booking: BookingItem
  onClose: () => void
  actions: BookingActionProps
  detailRef: RefObject<HTMLElement | null>
}) {
  const t = useTranslations('bookings.day')
  return (
    <section ref={detailRef} data-testid="bookings-day-detail" aria-label={t('detail')} className="overflow-hidden rounded-xl border border-border bg-card lg:sticky lg:top-4">
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5 sm:px-5">
        <h3 className="font-semibold text-foreground">{t('detail')}</h3>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('closeDetail')} data-testid="bookings-day-detail-close">
          <X aria-hidden />
        </Button>
      </header>
      <BookingList bookings={[booking]} {...actions} />
    </section>
  )
}

function CapacityLoading({ failed, onRetry }: { failed: boolean; onRetry?: () => void }) {
  const t = useTranslations('bookings')
  const tc = useTranslations('common')
  if (!failed) return <p data-testid="bookings-day-loading" className="px-5 py-6 text-sm text-muted-foreground">{t('loading')}</p>
  return (
    <div data-testid="bookings-day-error" className="flex flex-col items-center gap-3 px-5 py-10">
      <p className="text-muted-foreground">{t('couldntLoad')}</p>
      {onRetry ? <Button variant="outline" onClick={onRetry}>{tc('retry')}</Button> : null}
    </div>
  )
}

export function BookingsDayView({ date, bookings, capacity, capacityFailed = false, onRetry, heldGuests = 0, isPhone, ...actions }: BookingsDayViewProps) {
  const t = useTranslations('bookings.day')
  const tStaff = useTranslations('bookings.staff')
  const locale = useLocale()
  const staff = useStaffBookingActions()
  const [showCancelled, setShowCancelled] = useState(false)
  // The open booking belongs to the date it was opened on; another date starts with nothing open.
  const [opened, setOpened] = useState<{ date: string; id: string } | null>(null)
  const selectedId = opened?.date === date ? opened.id : null
  const detailRef = useRef<HTMLElement | null>(null)
  const day = useMemo(() => bookingsOn(bookings, date), [bookings, date])
  const shown = useMemo(() => day.filter((b) => showCancelled || !HIDDEN_UNLESS_SHOWN.has(b.status)), [day, showCancelled])
  const periods = useMemo(() => (capacity?.date === date ? capacity.periods : []), [capacity, date])
  const tableMinutes = capacity?.tableMinutes ?? null
  const slotMinutes = capacity?.slotMinutes ?? DEFAULT_SLOT_MINUTES
  const layout = useMemo(
    () => dayLayout({ periods: periods.map((p) => ({ key: p.key, first: p.first, last: p.last, slotTimes: p.slots.map((s) => s.time) })), bookings: shown, tableMinutes, slotMinutes }),
    [periods, shown, tableMinutes, slotMinutes]
  )
  const byId = useMemo(() => new Map(day.map((b) => [b.id, b])), [day])
  const selected = selectedId ? byId.get(selectedId) ?? null : null
  const ready = capacity?.date === date
  const closed = ready && capacity.hoursSet && !capacity.hoursOff && capacity.periods.length === 0

  const open = (id: string) => {
    setOpened({ date, id })
    if (isPhone) requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  return (
    <div className={cn('grid items-start gap-5', selected && 'lg:grid-cols-[minmax(0,1fr)_380px]')}>
      <section data-testid="bookings-day-view" className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-foreground">{formatDate(date, locale, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground"><DaySummaryLine bookings={day} heldGuests={heldGuests} /></p>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <Switch checked={showCancelled} onCheckedChange={setShowCancelled} aria-label={t('showCancelled')} data-testid="bookings-day-show-cancelled" />
              <span aria-hidden>{t('showCancelled')}</span>
            </label>
            <Button variant="outline" onClick={() => staff.openNew(date)} data-testid="bookings-day-new-button" className="h-9 shrink-0">
              <Plus aria-hidden />
              {tStaff('add')}
            </Button>
          </div>
        </header>
        {!ready ? <CapacityLoading failed={capacityFailed} onRetry={onRetry} /> : null}
        {closed ? (
          <p data-testid="bookings-day-closed" className="border-b border-border bg-muted/30 px-5 py-3 text-sm font-medium text-muted-foreground">{t('closed')}</p>
        ) : null}
        {ready && shown.length === 0 ? (
          <p data-testid="bookings-day-empty" className="px-5 py-6 text-center text-sm text-muted-foreground">{t('noBookings')}</p>
        ) : null}
        {ready && layout.height > 0 ? (
          <Timeline layout={layout} periods={periods} bookings={byId} selectedId={selectedId} onOpen={open} />
        ) : null}
      </section>
      {selected ? <Detail booking={selected} onClose={() => setOpened(null)} actions={actions} detailRef={detailRef} /> : null}
    </div>
  )
}
