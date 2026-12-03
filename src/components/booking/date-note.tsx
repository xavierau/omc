'use client'

/**
 * BOOK-020 (spec AC-4, AC-5, UI Feedback States): what a special date adds
 * above its time list on /b.
 * - DateNote: the restaurant's note for that date, both set languages
 *   (zh-HK first), as text only (R83: React escapes it; no links are made).
 * - DateTooLarge: the chosen party is above that date's largest party; the
 *   same "超過 N 位？請在 WhatsApp 聯絡我們" line as the party picker, with that date's N.
 */
import { useTranslations } from 'next-intl'
import { MessageCircle, Sparkles } from 'lucide-react'
import { HOURS_LANGUAGES, type SpecialDateNote } from '@/domain/value-objects/booking-hours'

export function DateNote({ note }: { note: SpecialDateNote | null }) {
  const t = useTranslations('booking.picker')
  const langs = note ? HOURS_LANGUAGES.filter((lang) => note[lang] !== '') : []
  if (!note || langs.length === 0) return null
  return (
    <section data-testid="booking-date-note" aria-label={t('dateNoteTitle')} className="space-y-1.5 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-primary"><Sparkles className="size-3.5" aria-hidden />{t('dateNoteTitle')}</p>
      {langs.map((lang) => (
        <p key={lang} lang={lang === 'zh_hk' ? 'zh-HK' : 'en'} className="text-sm leading-relaxed whitespace-pre-line break-words text-foreground">{note[lang]}</p>
      ))}
    </section>
  )
}

export function DateTooLarge({ max, retryUrl }: { max: number; retryUrl: string | null }) {
  const t = useTranslations('booking.picker')
  const text = t('largeParty', { max })
  return (
    <div data-testid="booking-date-too-large" role="status" className="space-y-1 rounded-lg bg-pending-soft p-3 text-sm">
      <p className="font-medium text-foreground">{t('dateMaxParty', { max })}</p>
      {retryUrl ? (
        <a href={retryUrl} className="inline-flex min-h-6 items-center gap-1.5 text-primary underline-offset-2 hover:underline">
          <MessageCircle className="size-4" aria-hidden />{text}
        </a>
      ) : (
        <p className="text-muted-foreground">{text}</p>
      )}
    </div>
  )
}
