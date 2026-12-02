'use client'

/**
 * BOOK-009 S2 (AC-6, AC-7, AC-9): the booking form when the restaurant has
 * booking hours: party buttons, a closed-day calendar, the day's slots, table
 * time, name, notes, terms and a summary bar. The diner's number is shown
 * masked and never sent (BOOK-001 R2, R10); text renders as text (R3).
 * BOOK-010 (AC-12, AC-13): with the server's room, days and slots that cannot
 * take the chosen party show 已滿; a party change clears a choice that no
 * longer fits; a `full` refusal reads "這個時段剛剛滿了".
 * BOOK-014 W3: with a deposit plan, the deposit line above the summary bar
 * and "Pay deposit HK$X and send"; a hold goes to /p; a 503 shows the
 * payment-unavailable state.
 * BOOK-020: a special date's own settings (settingsOn, the same resolver the
 * server uses): its note above the times, its seatings, its dining time, its
 * largest party (above it: the WhatsApp line with that date's N) and its deposit plan.
 */
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { AlertTriangle } from 'lucide-react'
import { termsRequired as hasTerms, type BookingHours } from '@/domain/value-objects/booking-hours'
import { windowEnd } from '@/domain/services/booking-hours'
import { useBookingSlotForm } from '@/hooks/use-booking-slot-form'
import { BookingFormNotice } from './booking-form'
import { BookingUnavailable } from './booking-unavailable'
import { PartyPicker } from './party-picker'
import { DayCalendar } from './day-calendar'
import { SlotList, TableTime } from './slot-list'
import { TermsBlock } from './terms-block'
import { SummaryBar } from './summary-bar'
import { SlotBookingSent } from './slot-booking-sent'
import { SlotTextFields } from './slot-text-fields'
import { dayLabel } from './booking-date-label'
import { refitChoice, slotFits } from './slot-picker-model'
import { DepositLine, DepositRedirect, DepositTerms, DepositUnavailable } from './deposit-line'
import { depositPlanOn, type DepositPlans } from '@/domain/value-objects/deposit-plan'
import { settingsOn, widestPartyMax } from '@/domain/services/special-date-settings'
import { DateNote, DateTooLarge } from './date-note'
import type { SlotRoom } from '@/application/booking/resolve-booking-link'

export interface BookingSlotFormProps {
  token: string
  maskedPhone: string
  maxPartySize: number
  retryUrl: string | null
  today: string
  schedule: { hours: BookingHours; nowTime: string; room?: SlotRoom }
  preview?: boolean
  /** BOOK-014 W3: the restaurant's deposit terms; absent = no deposit asked. BOOK-020: per date. */
  deposit?: DepositPlans | null
}

/** Fields this form places an error next to (date/time refusals show as the times-changed notice). */
const SLOT_FIELDS = ['partySize', 'date', 'time', 'name', 'notes']

function Heading({ title, aside }: { title: string; aside?: string }) {
  return (
    <div className="flex items-baseline justify-between">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {aside ? <span className="text-xs text-muted-foreground">{aside}</span> : null}
    </div>
  )
}

function TimesChanged({ time, full }: { time: string; full: boolean }) {
  const t = useTranslations('booking.picker')
  return (
    <div data-testid="booking-times-changed" data-reason={full ? 'full' : 'changed'} role="alert" className="space-y-1 rounded-lg bg-pending-soft p-3 text-sm">
      <p className="flex items-center gap-1.5 font-semibold text-pending-foreground"><AlertTriangle className="size-4" aria-hidden />{t(full ? 'fullTitle' : 'timesChangedTitle')}</p>
      <p className="text-foreground">{t(full ? 'fullBody' : 'timesChangedBody', { time })}</p>
    </div>
  )
}

export function BookingSlotForm({ token, maskedPhone, maxPartySize, retryUrl, today, schedule, preview = false, deposit }: BookingSlotFormProps) {
  const t = useTranslations('booking')
  const router = useRouter()
  const { hours } = schedule
  const clock = { today, nowTime: schedule.nowTime }
  const termsRequired = hasTerms(hours)
  const form = useBookingSlotForm({ token, termsRequired, preview, refresh: () => router.refresh() })
  const { values, set, outcome } = form
  const errors = outcome?.kind === 'fields' ? outcome.errors : {}
  // BOOK-020: the picker offers up to any date's largest party; the chosen date's own settings below.
  const source = { bookingHours: hours, maxPartySize }
  const partyMax = widestPartyMax(source, today, { window: true })
  const day = values.date ? settingsOn(source, values.date) : null
  const tooLarge = day !== null && values.partySize !== null && values.partySize > day.maxPartySize
  const plan = depositPlanOn(deposit, values.date)
  // BOOK-010: only with room data (absent = BOOK-009 days and slots).
  const fits = schedule.room ? slotFits(schedule.room, values.partySize) : undefined
  const pickParty = (n: number) => {
    set('partySize', n)
    if (!schedule.room) return
    const cleared = refitChoice(values, hours, clock, slotFits(schedule.room, n))
    if (cleared.date !== undefined) set('date', '')
    else if (cleared.time !== undefined) set('time', '')
  }

  if (outcome?.kind === 'sent') return <SlotBookingSent values={values} termsAccepted={termsRequired && values.accepted} />
  if (outcome?.kind === 'gone') return <BookingUnavailable reason={outcome.state} retryUrl={retryUrl} />
  if (outcome?.kind === 'redirect') return <DepositRedirect url={outcome.url} />
  if (outcome?.kind === 'payment_unavailable') return <DepositUnavailable retryUrl={retryUrl} />

  return (
    <form data-testid="booking-form" data-variant="slots" noValidate className="space-y-6" onSubmit={(e) => { e.preventDefault(); void form.submit() }}>
      <p className="text-sm text-muted-foreground">
        {t('phoneLabel')} <span data-testid="booking-masked-phone" className="font-medium text-foreground tabular-nums">{maskedPhone}</span>
      </p>
      <PartyPicker max={partyMax} errorMax={day?.maxPartySize} value={values.partySize} onChange={pickParty} retryUrl={retryUrl} error={errors.partySize} />
      <section className="space-y-2">
        <Heading title={t('date')} aside={t('picker.bookableUntil', { date: dayLabel(t, windowEnd(hours, today)) })} />
        <DayCalendar hours={hours} clock={clock} value={values.date} onChange={(d) => set('date', d)} fits={fits} />
      </section>
      <section className="space-y-3">
        <Heading title={t('time')} aside={values.date ? dayLabel(t, values.date) : undefined} />
        {form.changedTime ? <TimesChanged time={form.changedTime} full={errors.time === 'full'} /> : null}
        <DateNote note={day?.note ?? null} />
        {tooLarge && day ? <DateTooLarge max={day.maxPartySize} retryUrl={retryUrl} />
          : <SlotList hours={hours} clock={clock} date={values.date} value={values.time} onChange={(time) => set('time', time)} fits={fits} party={values.partySize} />}
        <TableTime minutes={day ? day.tableMinutes : hours.tableMinutes} />
      </section>
      <SlotTextFields name={values.name} notes={values.notes} errors={errors} onChange={(k, v) => set(k, v)} />
      {termsRequired ? <TermsBlock terms={hours.terms} accepted={values.accepted} onChange={(a) => set('accepted', a)} error={errors.acceptTerms} /> : null}
      <BookingFormNotice outcome={outcome} placed={termsRequired ? [...SLOT_FIELDS, 'acceptTerms'] : SLOT_FIELDS} />
      <DepositTerms plan={plan} />
      <DepositLine plan={tooLarge ? null : plan} partySize={values.partySize} />
      <SummaryBar values={values} missing={tooLarge ? 'party' : form.missing} submitting={form.submitting} preview={preview} deposit={tooLarge ? null : plan} />
    </form>
  )
}
