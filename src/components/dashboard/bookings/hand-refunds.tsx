'use client'

/**
 * BOOK-018 (spec AC-1, AC-2, AC-4, UI Feedback States): "N guests' deposits
 * need refunding by hand" on the Bookings page, above every view, only while
 * there are any. Open shows the list (a dialog on desktop, a bottom sheet on a
 * phone): guest, phone, amount, booking date and time, when they paid, and why
 * ("the guest's card is closed"). Each row closes with BOOK-017's "Refunded
 * another way" behind the same confirm step. The bookings themselves lapsed
 * and stay hidden in every view.
 */
import { useLocale, useTranslations } from 'next-intl'
import { HandCoins } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatMoney } from '@/domain/value-objects/money'
import type { HandRefundDeposit } from '@/domain/ports/booking-deposit'
import { formatDate } from './booking-dates'
import type { HandRefundsState } from './use-hand-refunds'
import { useIsPhone } from './use-media'

// The same frames as the staff dialogs (staff-booking-dialogs.tsx).
const DIALOG = 'max-h-[92dvh] overflow-y-auto md:right-auto! md:bottom-auto! md:left-1/2! md:top-[6vh] md:w-[min(560px,calc(100vw-2rem))] md:-translate-x-1/2 md:rounded-xl md:border'
const SHEET = 'max-h-[92dvh] overflow-y-auto rounded-t-2xl'

export function paidAtText(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Hong_Kong', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
}

function bookingWhen(d: HandRefundDeposit, locale: string): string {
  return `${formatDate(d.bookingDate, locale, { weekday: 'short', day: 'numeric', month: 'short' })}, ${d.bookingTime}`
}

export function HandRefundNotice({ count, onOpen }: { count: number; onOpen: () => void }) {
  const t = useTranslations('bookings.handRefund')
  if (count === 0) return null
  return (
    <div
      data-testid="bookings-hand-refund-notice" data-count={count} role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-foreground"
    >
      <HandCoins aria-hidden className="size-4 shrink-0 text-destructive" />
      <span className="min-w-0 flex-1 font-medium">{t('notice', { count })}</span>
      <Button size="sm" variant="outline" onClick={onOpen} data-testid="bookings-hand-refund-open">{t('open')}</Button>
    </div>
  )
}

export function HandRefundRow({ d, onAsk, disabled }: { d: HandRefundDeposit; onAsk: () => void; disabled: boolean }) {
  const t = useTranslations('bookings.handRefund')
  const locale = useLocale()
  return (
    <li data-testid={`bookings-hand-refund-row-${d.depositId}`} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium text-foreground">
          {d.name ?? t('noName')}
          {d.phone ? <span className="ml-2 font-normal tabular-nums text-muted-foreground">{d.phone}</span> : null}
        </p>
        <p className="text-sm text-foreground">
          <span className="tabular-nums font-medium">{formatMoney(d.amount)}</span>
          {' · '}
          {t('booking', { when: bookingWhen(d, locale) })}
        </p>
        <p className="text-sm text-muted-foreground">{d.paidAt ? t('paidAt', { when: paidAtText(d.paidAt, locale) }) : null}</p>
        <p className="text-sm text-destructive" data-reason={d.reason}>{t('reasonCardUnavailable')}</p>
      </div>
      <Button
        variant="outline" size="sm" className="shrink-0" disabled={disabled} onClick={onAsk}
        data-testid={`bookings-hand-refund-row-${d.depositId}-refunded-elsewhere`}
      >
        {t('markButton')}
      </Button>
    </li>
  )
}

function Confirm({ state }: { state: HandRefundsState }) {
  const t = useTranslations('bookings.deposit')
  const locale = useLocale()
  const d = state.confirming as HandRefundDeposit
  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle className="text-lg font-semibold">{t('refundedElsewhere')}</SheetTitle>
        <SheetDescription>{t('refundedElsewhereConfirm')}</SheetDescription>
      </SheetHeader>
      <p className="mx-4 my-3 rounded-lg border border-border p-3 text-sm text-foreground">
        {d.name ? `${d.name} · ` : ''}{bookingWhen(d, locale)} · <span className="tabular-nums">{formatMoney(d.amount)}</span>
      </p>
      <SheetFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" size="lg" onClick={state.back} data-testid="bookings-hand-refund-back">{t('refundedElsewhereBack')}</Button>
        <Button size="lg" disabled={state.saving} onClick={() => void state.confirm()} data-testid="bookings-hand-refund-confirm">
          {t('refundedElsewhereMark')}
        </Button>
      </SheetFooter>
    </>
  )
}

export function HandRefundList({ state }: { state: HandRefundsState }) {
  const t = useTranslations('bookings.handRefund')
  const isPhone = useIsPhone()
  return (
    <Sheet open={state.open} onOpenChange={(open) => !open && state.closeList()}>
      <SheetContent side="bottom" className={cn(isPhone ? SHEET : DIALOG, 'gap-0 p-0')} data-testid="bookings-hand-refund-list">
        {state.confirming ? (
          <Confirm state={state} />
        ) : (
          <>
            <SheetHeader className="pr-12">
              <SheetTitle className="text-lg font-semibold">{t('title')}</SheetTitle>
              <SheetDescription>{t('description')}</SheetDescription>
            </SheetHeader>
            {state.deposits.length === 0 ? (
              <p className="px-4 pb-6 text-sm text-muted-foreground" data-testid="bookings-hand-refund-empty">{t('empty')}</p>
            ) : (
              <ul className="divide-y divide-border px-4 pb-4">
                {state.deposits.map((d) => (
                  <HandRefundRow key={d.depositId} d={d} disabled={state.saving} onAsk={() => state.ask(d)} />
                ))}
              </ul>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
