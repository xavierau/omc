'use client'

/**
 * INBOX-001 W2 AC-5: the view tabs and the conversation list. Each row shows
 * the contact (name, else number), the last message preview as plain text,
 * the time and the chips: unread, awaiting staff, window closing/closed,
 * failed, not a member, resolved. INBOX-002 W2: the Mine and Unassigned views
 * and the assignee chip on every row.
 */
import { useLocale, useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { INBOX_ASSIGNMENT_VIEWS, INBOX_VIEWS, type InboxView } from '@/domain/inbox/inbox-views'
import type { InboxConversationSummaryDto, InboxPreviewDto } from '@/application/inbox/inbox-dto'
import { displayName, formatListTime } from './inbox-format'
import { MEDIA_COPY, mediaCaption, previewMediaKind } from './inbox-media'
import { AssigneeChip } from './inbox-assignment'

/** Open first, then the assignment views next to it (spec AC-5), then the rest of slice 1. */
export const INBOX_TABS: readonly InboxView[] = [INBOX_VIEWS[0], ...INBOX_ASSIGNMENT_VIEWS, ...INBOX_VIEWS.slice(1)]

export function InboxViewTabs({ view, onChange }: { view: InboxView; onChange: (view: InboxView) => void }) {
  const t = useTranslations('inbox')
  return (
    <div role="tablist" aria-label={t('viewsLabel')} className="flex flex-wrap gap-1">
      {INBOX_TABS.map((v) => (
        <button key={v} type="button" role="tab" aria-selected={v === view} data-testid={`inbox-view-${v}`} onClick={() => onChange(v)}
          className={cn('shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
            v === view ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
          {t(`views.${v}`)}
        </button>
      ))}
    </div>
  )
}

function PreviewLine({ preview }: { preview: InboxPreviewDto | null }) {
  const t = useTranslations('inbox')
  if (!preview) return <span className="italic">{t('noMessages')}</span>
  const who = preview.direction === 'in' ? null : preview.automated ? t('previewAutomated') : t('previewStaff')
  const kind = previewMediaKind(preview)
  const caption = kind ? mediaCaption(preview.text) : null
  let body: string
  if (preview.purged || preview.media?.status === 'purged') body = t('purged')
  else if (kind) body = caption ? t('media.withCaption', { label: t(`media.${MEDIA_COPY[kind].label}`), caption }) : t(`media.${MEDIA_COPY[kind].label}`)
  else if (preview.templateName && preview.text === null) body = t('templateBadge', { name: preview.templateName })
  else body = preview.text ?? t('noText')
  return <span>{who ? `${who} ` : ''}{body}</span>
}

function Chips({ c }: { c: InboxConversationSummaryDto }) {
  const t = useTranslations('inbox')
  const id = `inbox-row-${c.id}`
  return (
    <span className="flex flex-wrap items-center gap-1">
      <AssigneeChip holder={c} testId={`inbox-assignee-chip-${c.id}`} />
      {c.chips.awaitingStaff ? <Badge variant="destructive" data-testid={`${id}-awaiting`}>{t('chips.awaitingStaff')}</Badge> : null}
      {c.chips.failed ? <Badge variant="destructive" data-testid={`${id}-failed`}>{t('chips.failed')}</Badge> : null}
      {c.chips.window !== 'open' ? (
        <Badge variant={c.chips.window === 'closing' ? 'outline' : 'secondary'} data-testid={`${id}-window`} data-state={c.chips.window}
          className={c.chips.window === 'closing' ? 'border-amber-500/60 text-amber-700 dark:text-amber-400' : undefined}>
          {t(`chips.window.${c.chips.window}`)}
        </Badge>
      ) : null}
      {c.chips.notMember ? <Badge variant="outline" data-testid={`${id}-not-member`}>{t('chips.notMember')}</Badge> : null}
      {c.chips.resolved ? <Badge variant="secondary" data-testid={`${id}-resolved`}>{t('chips.resolved')}</Badge> : null}
    </span>
  )
}

const EMPTY_KEYS: Partial<Record<InboxView, { title: string; hint: string }>> = {
  mine: { title: 'emptyMineTitle', hint: 'emptyMineHint' },
  unassigned: { title: 'emptyUnassignedTitle', hint: 'emptyUnassignedHint' },
}

export function InboxConversationList(props: {
  view?: InboxView
  conversations: InboxConversationSummaryDto[]
  selectedId: string | null
  onSelect: (id: string) => void
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  now: Date
}) {
  const t = useTranslations('inbox')
  const locale = useLocale()
  if (props.conversations.length === 0) {
    const empty = (props.view && EMPTY_KEYS[props.view]) ?? { title: 'emptyTitle', hint: 'emptyHint' }
    return (
      <div data-testid="inbox-list-empty" data-view={props.view ?? 'open'} className="m-3 rounded-md border border-dashed border-border p-6 text-center">
        <p className="text-sm font-medium">{t(empty.title)}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t(empty.hint)}</p>
      </div>
    )
  }
  return (
    <div className="space-y-2 p-2">
      <ul data-testid="inbox-list" className="space-y-1">
        {props.conversations.map((c) => {
          const name = displayName(c.contactName, c.memberName, c.phone)
          const selected = c.id === props.selectedId
          return (
            <li key={c.id}>
              <button type="button" data-testid={`inbox-row-${c.id}`} aria-current={selected ? 'true' : undefined} onClick={() => props.onSelect(c.id)}
                className={cn('w-full rounded-md border border-transparent px-3 py-2 text-left transition-colors hover:bg-muted',
                  selected && 'border-primary/40 bg-muted')}>
                <span className="flex items-center justify-between gap-2">
                  <span className={cn('min-w-0 truncate text-sm', c.chips.unread > 0 ? 'font-semibold' : 'font-medium')} title={name}>{name}</span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">{formatListTime(c.lastMessageAt, locale, props.now)}</span>
                    {c.chips.unread > 0 ? (
                      <span data-testid={`inbox-row-${c.id}-unread`} aria-label={t('unreadCount', { count: c.chips.unread })}
                        className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
                        {c.chips.unread > 99 ? '99+' : c.chips.unread}
                      </span>
                    ) : null}
                  </span>
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground"><PreviewLine preview={c.preview} /></span>
                <span className="mt-1 block"><Chips c={c} /></span>
              </button>
            </li>
          )
        })}
      </ul>
      {props.hasMore ? (
        <Button type="button" variant="outline" size="sm" className="w-full" data-testid="inbox-list-more" disabled={props.loadingMore} onClick={props.onLoadMore}>
          {props.loadingMore ? t('loading') : t('loadMore')}
        </Button>
      ) : null}
    </div>
  )
}
