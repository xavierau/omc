'use client'

/**
 * BOOK-022 (spec AC-1–AC-3, UI Feedback States): a booking's staff-only Table.
 * `TableBadge` shows it (the Table view); `TableControl` also sets, changes or
 * clears it inline (booking detail, Today, the Day view): trimmed, at most 20
 * characters with an inline error, "Table saved" on the toast. A table another
 * booking holds at an overlapping time shows "T3 is also booked 19:00 for 陳生
 * (4)" with Save anyway / Cancel. Nothing is sent to the guest.
 */
import { useState, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import { AlertTriangle, Pencil, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { BookingItem } from '@/hooks/use-bookings'
import { TABLE_LABEL_MAX_CHARS } from '@/domain/services/booking-table'
import type { TableClash } from './staff-booking-api'
import { useStaffBookingActions } from './use-staff-booking'

const charCount = (value: string) => [...value.trim()].length

/** The table as text, e.g. "Table T3" (nothing without one). */
export function TableBadge({ booking, className }: { booking: BookingItem; className?: string }) {
  const t = useTranslations('bookings.table')
  if (!booking.tableLabel) return null
  return (
    <span data-testid={`booking-row-${booking.id}-table`} className={cn('inline-flex min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground', className)}>
      <span className="text-muted-foreground">{t('label')}</span>
      <span className="truncate">{booking.tableLabel}</span>
    </span>
  )
}

function ClashWarning({ id, clashes, busy, onSave, onCancel }: { id: string; clashes: TableClash[]; busy: boolean; onSave: () => void; onCancel: () => void }) {
  const t = useTranslations('bookings.table')
  return (
    <div role="alert" data-testid={`booking-row-${id}-table-clash`} className="flex flex-col gap-2 rounded-lg border border-accent/40 bg-pending-soft p-2.5 text-sm text-pending-foreground">
      {clashes.map((c) => (
        <p key={c.id} className="flex items-start gap-1.5">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{t('clash', { table: c.table, time: c.time, name: c.name ?? t('noName'), party: c.partySize })}</span>
        </p>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={onSave} data-testid={`booking-row-${id}-table-save-anyway`}>{t('saveAnyway')}</Button>
        <Button size="sm" variant="outline" onClick={onCancel} data-testid={`booking-row-${id}-table-clash-cancel`}>{t('cancel')}</Button>
      </div>
    </div>
  )
}

function TableEditor({ booking, onDone }: { booking: BookingItem; onDone: () => void }) {
  const t = useTranslations('bookings.table')
  const staff = useStaffBookingActions()
  const [value, setValue] = useState(booking.tableLabel ?? '')
  const [saving, setSaving] = useState(false)
  const [clashes, setClashes] = useState<TableClash[] | null>(null)
  const [serverTooLong, setServerTooLong] = useState(false)
  const tooLong = serverTooLong || charCount(value) > TABLE_LABEL_MAX_CHARS
  const id = booking.id

  async function save(confirmClash: boolean) {
    if (saving || charCount(value) > TABLE_LABEL_MAX_CHARS) return
    setSaving(true)
    const outcome = await staff.saveTable(id, value, confirmClash)
    setSaving(false)
    if (outcome.kind === 'clash') setClashes(outcome.clashes)
    else if (outcome.kind === 'too_long') setServerTooLong(true)
    else if (outcome.kind !== 'error') onDone()
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void save(false)
  }

  if (clashes) {
    return <ClashWarning id={id} clashes={clashes} busy={saving} onSave={() => void save(true)} onCancel={() => setClashes(null)} />
  }
  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-1.5" data-testid={`booking-row-${id}-table-form`}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          autoFocus value={value} onChange={(e) => { setValue(e.target.value); setServerTooLong(false) }}
          aria-label={t('inputLabel')} placeholder={t('placeholder')} aria-invalid={tooLong}
          aria-describedby={tooLong ? `booking-row-${id}-table-error` : undefined}
          data-testid={`booking-row-${id}-table-input`} className="h-9 w-56 min-w-0 flex-1 sm:flex-none"
        />
        <Button type="submit" size="sm" disabled={saving || tooLong} data-testid={`booking-row-${id}-table-save`}>{t('save')}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone} data-testid={`booking-row-${id}-table-cancel`}>{t('cancel')}</Button>
      </div>
      {tooLong ? (
        <p id={`booking-row-${id}-table-error`} role="alert" data-testid={`booking-row-${id}-table-error`} className="text-xs text-destructive">
          {t('tooLong', { max: TABLE_LABEL_MAX_CHARS, count: charCount(value) })}
        </p>
      ) : null}
    </form>
  )
}

/** The table with Set / Change, or its inline editor. */
export function TableControl({ booking, className }: { booking: BookingItem; className?: string }) {
  const t = useTranslations('bookings.table')
  const [editing, setEditing] = useState(false)
  if (editing) return <div className={cn('w-full', className)}><TableEditor booking={booking} onDone={() => setEditing(false)} /></div>
  const label = booking.tableLabel
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1', className)}>
      {label ? <TableBadge booking={booking} className="text-sm" /> : null}
      <Button
        type="button" variant="ghost" size="sm" onClick={() => setEditing(true)}
        aria-label={label ? t('change', { table: label }) : t('set')}
        data-testid={`booking-row-${booking.id}-table-edit`} className="h-7 px-2 text-muted-foreground"
      >
        {label ? <Pencil aria-hidden className="size-3.5" /> : <><Plus aria-hidden className="size-3.5" />{t('set')}</>}
      </Button>
    </span>
  )
}
