'use client'

/**
 * INBOX-001 W2 AC-6: one bubble. Diner messages on the left; staff and
 * automated replies on the right, with author, time, delivery ticks and a
 * template badge. Text is React text only (R8): no HTML, no auto-linking.
 */
import { useLocale, useTranslations } from 'next-intl'
import { AlertCircle, Check, CheckCheck, Clock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { InboxMessageDto } from '@/application/inbox/inbox-dto'
import type { DeliveryStatus } from '@/domain/inbox/delivery-status'
import { errorKey, formatInboxTime } from './inbox-format'
import { mediaCaption } from './inbox-media'
import { MessageMedia } from './inbox-media-message'

export function DeliveryTicks({ status, testId }: { status: DeliveryStatus | null; testId?: string }) {
  const t = useTranslations('inbox')
  if (!status) return null
  const label = t(`status.${status}`)
  const common = { 'data-testid': testId, 'data-status': status, 'aria-label': label, role: 'img' as const }
  if (status === 'pending') return <Clock {...common} className="h-3.5 w-3.5 text-muted-foreground" />
  if (status === 'sent') return <Check {...common} className="h-3.5 w-3.5 text-muted-foreground" />
  if (status === 'delivered') return <CheckCheck {...common} className="h-3.5 w-3.5 text-muted-foreground" />
  if (status === 'read') return <CheckCheck {...common} className="h-3.5 w-3.5 text-sky-600" />
  return <AlertCircle {...common} className="h-3.5 w-3.5 text-destructive" />
}

function MessageText({ message }: { message: InboxMessageDto }) {
  const t = useTranslations('inbox')
  if (message.purged || message.media?.status === 'purged') return <p className="text-sm italic text-muted-foreground" data-testid={`inbox-message-${message.id}-purged`}>{t('purged')}</p>
  // INBOX-003 W2: a photo / voice note (ruling #1: no caption = text null, no "(no text)" line).
  if (message.media) return <MessageMedia id={message.id} media={message.media} caption={mediaCaption(message.text)} />
  if (message.text === null) return <p className="text-sm italic text-muted-foreground">{t('noText')}</p>
  return <p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{message.text}</p>
}

export function MessageBubble(props: {
  message: InboxMessageDto
  retrying: boolean
  retryError: string | null
  readOnly: boolean
  onRetry: (id: string) => void
}) {
  const { message } = props
  const t = useTranslations('inbox')
  const locale = useLocale()
  const outgoing = message.direction === 'out'
  const author = message.author === 'diner' ? null : message.author === 'automated' ? t('automated') : (message.staffName ?? t('staff'))
  const id = `inbox-message-${message.id}`
  return (
    <li data-testid={id} data-author={message.author} className={cn('flex', outgoing ? 'justify-end' : 'justify-start')}>
      <div className={cn(
        'max-w-[85%] space-y-1 rounded-lg px-3 py-2 sm:max-w-[75%]',
        outgoing ? (message.author === 'automated' ? 'border border-border bg-muted/40' : 'bg-primary/10') : 'bg-muted',
        message.status === 'failed' && 'ring-1 ring-destructive/40'
      )}>
        {author || message.templateName ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {author ? <span className="text-xs font-medium text-muted-foreground">{author}</span> : null}
            {message.templateName ? (
              <Badge variant="outline" data-testid={`${id}-template`} className="max-w-full truncate">{t('templateBadge', { name: message.templateName })}</Badge>
            ) : null}
          </div>
        ) : null}
        <MessageText message={message} />
        <div className="flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
          <span>{formatInboxTime(message.sentAt, locale)}</span>
          {outgoing ? <DeliveryTicks status={message.status} testId={`${id}-status`} /> : null}
        </div>
        {message.status === 'failed' ? (
          <div className="space-y-1 border-t border-destructive/20 pt-1">
            <p data-testid={`${id}-error`} role="alert" className="text-xs text-destructive">
              {t('sendFailedLine', { error: message.statusError ?? t('status.failed') })}
            </p>
            {props.retryError ? <p data-testid={`${id}-retry-error`} role="alert" className="text-xs text-destructive">{t(errorKey(props.retryError))}</p> : null}
            {message.retryable && !props.readOnly ? (
              <Button type="button" size="sm" variant="outline" className="h-7" disabled={props.retrying}
                data-testid={`${id}-retry`} onClick={() => props.onRetry(message.id)}>
                {props.retrying ? t('retrying') : t('retry')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  )
}

/** The staff member's message while its send is in flight (AC-8 "pending tick"). */
export function PendingBubble({ text }: { text: string }) {
  const t = useTranslations('inbox')
  return (
    <li data-testid="inbox-message-pending" className="flex justify-end">
      <div className="max-w-[85%] space-y-1 rounded-lg bg-primary/10 px-3 py-2 opacity-70 sm:max-w-[75%]">
        <p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{text}</p>
        <div className="flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
          <span>{t('sending')}</span>
          <DeliveryTicks status="pending" />
        </div>
      </div>
    </li>
  )
}
