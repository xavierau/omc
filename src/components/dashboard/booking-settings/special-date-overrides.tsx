'use client'

/**
 * BOOK-020 (spec AC-1..AC-6, UI Feedback States): an open special date's own
 * settings, folded under "More settings" on its row: fixed seating times,
 * dining time, the two guest limits, the largest party, a note for guests
 * (zh-HK, en) and the deposit rule. Blank = the normal setting. The row shows
 * the summary line; each field shows the server's error for it (R82). The
 * deposit field is hidden while deposits are unavailable (R84).
 */
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import {
  MAX_SEATINGS_PER_DAY,
  SPECIAL_NOTE_MAX_CHARS,
  TABLE_MINUTES_OPTIONS,
  type SpecialBookingDate,
  type TableMinutes,
} from '@/domain/value-objects/booking-hours'
import { DEPOSIT_MAX_WHOLE, DEPOSIT_MIN_WHOLE, type DepositMode } from '@/domain/value-objects/deposit-rule'
import type { SettingsErrors } from './hours-errors'
import { HoursFieldError } from './block'
import { Segmented } from './segmented'
import {
  depositKindOf,
  depositLineError,
  moreOpenFor,
  overrideSummary,
  withDeposit,
  withDepositKind,
  withLimit,
  withMaxParty,
  withNote,
  withSeatings,
  withTableMinutes,
  type DepositKind,
  type OverrideField,
} from './special-date-model'

const TEXTAREA = 'w-full rounded-lg border border-input bg-background px-3 py-2 text-sm leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive'
const TIME = 'h-9 w-28 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive'

export interface SpecialDateOverridesProps {
  special: SpecialBookingDate
  stem: string
  errors: SettingsErrors
  /** BOOK-014: deposits can be taken (an active account); otherwise the deposit field is hidden (R84). */
  depositsAvailable: boolean
  onChange: (next: SpecialBookingDate) => void
}

type Translate = ReturnType<typeof useTranslations<'bookingSettings.bookingHours.override'>>

/** The server's code for one field of this date, or null. */
function overrideError(errors: SettingsErrors, date: string, field: OverrideField | 'limits' | 'note'): string | null {
  const key = `bookingHours.special.${date}.${field}`
  if (errors[key]) return errors[key]
  const nested = Object.keys(errors).find((k) => k.startsWith(`${key}.`))
  return nested ? errors[nested] : null
}

function errorText(t: Translate, code: string | null): string | null {
  if (!code) return null
  return t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.invalid')
}

/** The summary line on the row (spec UI states). */
export function OverrideSummary({ special, stem }: { special: SpecialBookingDate; stem: string }) {
  const t = useTranslations('bookingSettings.bookingHours.override')
  const text = overrideSummary(special, {
    hours: (n) => t('summary.hours', { n }),
    minutes: (n) => t('summary.minutes', { n }),
    party: (n) => t('summary.party', { n }),
    deposit: (amount, mode) => t('summary.deposit', { amount, mode }),
    noDeposit: t('summary.noDeposit'),
    note: t('summary.note'),
  })
  if (!text) return null
  return <p data-testid={`${stem}-summary`} className="text-xs font-medium text-primary tabular-nums">{text}</p>
}

function Seatings({ special, stem, error, onChange }: { special: SpecialBookingDate; stem: string; error: string | null; onChange: SpecialDateOverridesProps['onChange'] }) {
  const t = useTranslations('bookingSettings.bookingHours.override')
  const seatings = special.seatings ?? []
  const set = (next: string[]) => onChange(withSeatings(special, next))
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">{t('seatings')}</legend>
      <p className="text-xs text-muted-foreground">{t('seatingsHint')}</p>
      <div className="flex flex-wrap items-center gap-2" data-testid={`${stem}-seatings`}>
        {seatings.map((time, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            <input type="time" step={300} value={time} aria-label={t('seatingN', { n: i + 1 })} aria-invalid={error ? true : undefined}
              data-testid={`${stem}-seating-${i}`} className={TIME} onChange={(e) => set(seatings.map((s, j) => (j === i ? e.target.value : s)))} />
            <button type="button" aria-label={t('seatingRemove', { n: i + 1 })} data-testid={`${stem}-seating-${i}-remove`}
              onClick={() => set(seatings.filter((_, j) => j !== i))}
              className="inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring">
              <X className="size-4" aria-hidden />
            </button>
          </span>
        ))}
        {seatings.length < MAX_SEATINGS_PER_DAY ? (
          <button type="button" onClick={() => set([...seatings, ''])} data-testid={`${stem}-seating-add`}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-dashed border-primary px-3 text-sm font-medium text-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring">
            <Plus className="size-4" aria-hidden />{t('seatingAdd')}
          </button>
        ) : null}
      </div>
      <HoursFieldError message={errorText(t, error)} testId={`${stem}-seatings-error`} />
    </fieldset>
  )
}

function NumberInput({ id, label, value, error, onValue, unit, message }: {
  id: string; label: string; value: number | null | undefined; error: string | null; onValue: (v: string) => void; unit?: string
  /** The sentence for any error on this field (default: by its code). */
  message?: string
}) {
  const t = useTranslations('bookingSettings.bookingHours.override')
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <div className="flex items-center gap-2">
        <Input id={id} type="number" inputMode="numeric" min={1} step={1} className="w-28" value={value ?? ''} placeholder={t('usual')}
          aria-invalid={error ? true : undefined} onChange={(e) => onValue(e.target.value)} data-testid={id} />
        {unit ? <span className="text-sm text-muted-foreground">{unit}</span> : null}
      </div>
      <HoursFieldError message={error ? (message ?? errorText(t, error)) : null} testId={`${id}-error`} />
    </div>
  )
}

function DepositOverride({ special, stem, errors, onChange }: Omit<SpecialDateOverridesProps, 'depositsAvailable'>) {
  const t = useTranslations('bookingSettings.bookingHours.override')
  const kind = depositKindOf(special)
  const d = special.deposit
  const err = (field: string) => errors[`bookingHours.special.${special.date}.deposit.${field}`] ?? null
  const kinds: DepositKind[] = ['normal', 'off', 'on']
  const modes: DepositMode[] = ['per_guest', 'per_booking']
  return (
    <fieldset className="space-y-2" data-testid={`${stem}-deposit`}>
      <legend className="text-sm font-medium">{t('deposit')}</legend>
      <Segmented label={t('deposit')} value={kind} testId={`${stem}-deposit-kind`}
        options={kinds.map((k) => ({ value: k, label: t(`depositKind.${k}`) }))} onChange={(k) => onChange(withDepositKind(special, k))} />
      {kind === 'on' && d ? (
        <div className="space-y-3">
          <Segmented label={t('depositMode')} value={d.mode} testId={`${stem}-deposit-mode`}
            options={modes.map((m) => ({ value: m, label: t(`depositModes.${m}`) }))} onChange={(mode) => onChange(withDeposit(special, { mode }))} />
          <div className="flex flex-wrap gap-4">
            <NumberInput id={`${stem}-deposit-amount`} label={t('depositAmount')} value={d.amount || null} error={err('amount')}
              message={t('errors.depositAmount', { min: DEPOSIT_MIN_WHOLE, max: DEPOSIT_MAX_WHOLE })}
              onValue={(amount) => onChange(withDeposit(special, { amount }))} />
            <NumberInput id={`${stem}-deposit-from`} label={t('depositFrom')} value={d.fromPartySize || null} error={err('fromPartySize')}
              message={t('errors.depositFrom')}
              onValue={(fromPartySize) => onChange(withDeposit(special, { fromPartySize }))} />
          </div>
        </div>
      ) : null}
      <HoursFieldError message={errorText(t, depositLineError(errors, special.date, kind))} testId={`${stem}-deposit-error`} />
    </fieldset>
  )
}

export function SpecialDateOverrides({ special, stem, errors, depositsAvailable, onChange }: SpecialDateOverridesProps) {
  const t = useTranslations('bookingSettings.bookingHours.override')
  const tHours = useTranslations('bookingSettings.bookingHours')
  const at = (field: OverrideField | 'limits' | 'note') => overrideError(errors, special.date, field)
  const anyError = Object.keys(errors).some((k) => k.startsWith(`bookingHours.special.${special.date}.`))
  // Stays open while the admin edits (an edit clears the errors); a save with errors opens it.
  // Review F7: a different date at this index (a row above removed) starts closed (moreOpenFor).
  const [shown, setShown] = useState({ date: special.date, open: anyError })
  const view = moreOpenFor(shown, special.date, anyError)
  if (view !== shown) setShown(view)
  const open = view.open
  useEffect(() => {
    if (anyError) setShown((s) => (s.open ? s : { ...s, open: true }))
  }, [anyError])
  const tableOptions: Array<TableMinutes | null> = [null, ...TABLE_MINUTES_OPTIONS]
  return (
    <details className="group rounded-lg border border-border" open={open} onToggle={(e) => { const next = e.currentTarget.open; setShown((s) => (s.open === next ? s : { ...s, open: next })) }} data-testid={`${stem}-more`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden">
        <span>{t('more')}</span>
        <span className="text-xs text-muted-foreground group-open:hidden">{t('moreHint')}</span>
      </summary>
      <div className="space-y-4 border-t border-border px-3 py-3">
        <Seatings special={special} stem={stem} error={at('seatings')} onChange={onChange} />
        <div className="space-y-1.5">
          <p className="text-sm font-medium">{t('tableTime')}</p>
          <Segmented label={t('tableTime')} value={special.tableMinutes ?? null} testId={`${stem}-table-time`}
            options={tableOptions.map((m) => ({ value: m, label: m === null ? t('usual') : tHours('tableOption', { minutes: m }) }))}
            onChange={(m) => onChange(withTableMinutes(special, m))} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberInput id={`${stem}-limit-slot`} label={t('perSlot')} value={special.limits?.perSlot} error={at('limits.perSlot') ?? errors[`bookingHours.special.${special.date}.limits`] ?? null}
            unit={t('guests')} onValue={(v) => onChange(withLimit(special, 'perSlot', v))} />
          <NumberInput id={`${stem}-limit-meal`} label={t('perMeal')} value={special.limits?.perMeal} error={at('limits.perMeal')}
            unit={t('guests')} onValue={(v) => onChange(withLimit(special, 'perMeal', v))} />
          <NumberInput id={`${stem}-max-party`} label={t('maxParty')} value={special.maxPartySize} error={at('maxPartySize')}
            unit={t('guests')} onValue={(v) => onChange(withMaxParty(special, v))} />
        </div>
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-medium">{t('note')}</legend>
          {(['zh_hk', 'en'] as const).map((lang) => (
            <div key={lang} className="space-y-1.5">
              <label htmlFor={`${stem}-note-${lang}`} className="text-xs text-muted-foreground">{t(`noteLang.${lang}`)}</label>
              <textarea id={`${stem}-note-${lang}`} rows={3} maxLength={SPECIAL_NOTE_MAX_CHARS} lang={lang === 'zh_hk' ? 'zh-HK' : 'en'}
                value={special.note?.[lang] ?? ''} aria-invalid={at(`note.${lang}`) ? true : undefined} data-testid={`${stem}-note-${lang}`}
                onChange={(e) => onChange(withNote(special, lang, e.target.value))} className={cn(TEXTAREA)} />
              <HoursFieldError message={errorText(t, at(`note.${lang}`))} testId={`${stem}-note-${lang}-error`} />
            </div>
          ))}
          <p className="text-xs text-muted-foreground sm:col-span-2">{t('noteHint')}</p>
        </fieldset>
        {depositsAvailable ? <DepositOverride special={special} stem={stem} errors={errors} onChange={onChange} /> : null}
      </div>
    </details>
  )
}
