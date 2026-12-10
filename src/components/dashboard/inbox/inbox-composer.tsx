'use client'

/**
 * INBOX-001 W2 AC-7 / AC-8: the text composer (inside the 24 h window) with
 * the F7 quick replies. Ctrl/Cmd+Enter sends; plain Enter is a new line, so a
 * Cantonese IME's Enter never sends half a word. A refused or failed send
 * keeps the draft and shows the reason under it.
 */
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { MAX_STAFF_TEXT_LENGTH, staffTextError } from '@/domain/inbox/staff-send-rules'
import { quickRepliesFor } from '@/domain/inbox/quick-replies'
import type { ComposerAction, ComposerState } from '@/hooks/use-inbox'
import { errorKey } from './inbox-format'

const COUNT_FROM = MAX_STAFF_TEXT_LENGTH - 500

export function SendError({ error, providerError, testId }: { error: string | null; providerError: string | null; testId: string }) {
  const t = useTranslations('inbox')
  if (!error) return null
  return (
    <div data-testid={testId} data-error={error} role="alert" className="space-y-0.5 text-sm text-destructive">
      <p>{t(errorKey(error))}</p>
      {providerError ? <p className="text-xs">{t('providerError', { error: providerError })}</p> : null}
    </div>
  )
}

export function TextComposer(props: {
  state: ComposerState
  dispatch: (action: ComposerAction) => void
  onSubmit: (text: string) => void
}) {
  const t = useTranslations('inbox')
  const locale = useLocale()
  const { draft, sending } = props.state
  const length = Array.from(draft).length
  const invalid = staffTextError(draft) !== null
  const submit = () => {
    if (!sending && !invalid) props.onSubmit(draft)
  }
  return (
    <div data-testid="inbox-composer" className="space-y-2 border-t border-border p-3">
      <div className="flex gap-2 overflow-x-auto pb-1" aria-label={t('quickReplies')}>
        {quickRepliesFor(locale).map((reply, i) => (
          <button key={reply} type="button" data-testid={`inbox-quick-reply-${i}`} disabled={sending} title={reply}
            onClick={() => props.dispatch({ type: 'edit', draft: reply })}
            className="max-w-[16rem] shrink-0 truncate rounded-full border border-border px-3 py-1 text-xs hover:bg-muted disabled:opacity-50">
            {reply}
          </button>
        ))}
      </div>
      <label htmlFor="inbox-composer-input" className="sr-only">{t('composerLabel')}</label>
      <textarea id="inbox-composer-input" data-testid="inbox-composer-input" rows={3} value={draft} readOnly={sending}
        placeholder={t('composerPlaceholder')}
        onChange={(e) => props.dispatch({ type: 'edit', draft: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
        className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" />
      <SendError error={props.state.error} providerError={props.state.providerError} testId="inbox-composer-error" />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground" data-testid="inbox-composer-count">
          {length >= COUNT_FROM ? t('charCount', { count: length, max: MAX_STAFF_TEXT_LENGTH }) : t('sendHint')}
        </span>
        <Button type="button" data-testid="inbox-composer-send" disabled={sending || invalid} onClick={submit}>
          {sending ? t('sending') : t('send')}
        </Button>
      </div>
    </div>
  )
}
