'use client'

/**
 * INBOX-001 W2 AC-6..AC-9: the open conversation. Header (customer, member
 * link, resolve/reopen), banners (awaiting staff, window closing/closed,
 * resolved), day-grouped bubbles with "load older", then the composer: text
 * inside the window, the template panel after it, nothing while resolved.
 * INBOX-002 W2: the assignment bar under the header, and the locked composer
 * when someone else holds the conversation.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { InboxMessageDto, InboxThreadDto } from '@/application/inbox/inbox-dto'
import type { InboxTemplateDto } from '@/application/inbox/read-inbox'
import type { ActionResult, ComposerAction, ComposerState, InboxAssigneeOption, InboxLoadStatus } from '@/hooks/use-inbox'
import type { AssignNotice, AssignRequest } from '@/hooks/inbox-assignment'
import { useClearOnChange } from '@/hooks/use-clear-on-change'
import { AssignmentBar, LockedComposer } from './inbox-assignment'
import { composerMode, noticeSettled } from './inbox-assignee'
import { TextComposer } from './inbox-composer'
import { displayName, errorKey, formatInboxDay, groupByDay } from './inbox-format'
import { MessageBubble, PendingBubble } from './inbox-message'
import { TemplatePanel } from './inbox-template-panel'

type Conversation = InboxThreadDto['conversation']

function Banner({ testId, tone, children }: { testId: string; tone: 'warn' | 'info' | 'danger'; children: React.ReactNode }) {
  const tones = {
    warn: 'border-amber-500/40 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200',
    info: 'border-border bg-muted text-foreground',
    danger: 'border-destructive/30 bg-destructive/5 text-destructive',
  }
  return <div data-testid={testId} role="status" className={`border-b px-4 py-2 text-sm ${tones[tone]}`}>{children}</div>
}

function hoursAndMinutes(minutes: number) {
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 }
}

export function ThreadBanners({ conversation, onReopen, busy }: { conversation: Conversation; onReopen: () => void; busy: boolean }) {
  const t = useTranslations('inbox')
  if (conversation.resolved) {
    return (
      <Banner testId="inbox-banner-resolved" tone="info">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('bannerResolved')}</span>
          <Button type="button" size="sm" variant="outline" data-testid="inbox-banner-reopen" disabled={busy} onClick={onReopen}>{t('reopen')}</Button>
        </span>
      </Banner>
    )
  }
  return (
    <>
      {conversation.awaitingStaff ? (
        <Banner testId="inbox-banner-awaiting" tone="danger">
          {t('bannerAwaiting')}
          {conversation.handoffReason ? <span className="ml-1 text-xs opacity-80">({t(`handoffReason.${handoffReasonKey(conversation.handoffReason)}`)})</span> : null}
        </Banner>
      ) : null}
      {conversation.window.state === 'closing' ? (
        <Banner testId="inbox-banner-closing" tone="warn">{t('bannerClosing', hoursAndMinutes(conversation.window.remainingMinutes))}</Banner>
      ) : null}
      {conversation.window.state === 'closed' ? <Banner testId="inbox-banner-closed" tone="warn">{t('bannerClosed')}</Banner> : null}
    </>
  )
}

const HANDOFF_REASONS = ['keyword', 'agent', 'staff_reply', 'contact_us'] as const
export function handoffReasonKey(reason: string): string {
  return (HANDOFF_REASONS as readonly string[]).includes(reason) ? reason : 'other'
}

function ThreadHeader(props: {
  conversation: Conversation
  onBack: () => void
  onResolve: () => void
  onReopen: () => void
  onOpenMember: () => void
  busy: boolean
  actionError: string | null
  assignment: React.ReactNode
}) {
  const t = useTranslations('inbox')
  const c = props.conversation
  const name = displayName(c.contactName, c.memberName, c.phone)
  return (
    <div data-testid="inbox-customer" className="space-y-1 border-b border-border px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <Button type="button" size="icon" variant="ghost" className="-ml-2 shrink-0 lg:hidden" data-testid="inbox-thread-back" aria-label={t('back')} onClick={props.onBack}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold" title={name} data-testid="inbox-customer-name">{name}</h2>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {name !== c.phone ? <span className="font-mono">{c.phone}</span> : null}
              {c.memberId ? (
                <button type="button" data-testid="inbox-customer-member" onClick={props.onOpenMember} className="inline-flex min-h-6 items-center text-primary underline-offset-4 hover:underline">
                  {c.memberName ? t('memberNamed', { name: c.memberName }) : t('member')}
                </button>
              ) : (
                <Badge variant="outline" data-testid="inbox-customer-not-member">{t('chips.notMember')}</Badge>
              )}
            </p>
          </div>
        </div>
        {c.resolved ? (
          <Button type="button" size="sm" variant="outline" data-testid="inbox-reopen" disabled={props.busy} onClick={props.onReopen}>{t('reopen')}</Button>
        ) : (
          <Button type="button" size="sm" variant="outline" data-testid="inbox-resolve" disabled={props.busy} onClick={props.onResolve}>{t('resolve')}</Button>
        )}
      </div>
      {props.assignment}
      {props.actionError ? <p data-testid="inbox-action-error" role="alert" className="text-xs text-destructive">{t(errorKey(props.actionError))}</p> : null}
    </div>
  )
}

function Messages(props: {
  messages: InboxMessageDto[]
  pendingText: string | null
  hasOlder: boolean
  loadingOlder: boolean
  onLoadOlder: () => void
  readOnly: boolean
  onRetry: (id: string) => Promise<ActionResult>
}) {
  const t = useTranslations('inbox')
  const locale = useLocale()
  const [retrying, setRetrying] = useState<string | null>(null)
  const [retryErrors, setRetryErrors] = useState<Record<string, string>>({})
  const bottom = useRef<HTMLDivElement>(null)
  const newestId = props.messages[props.messages.length - 1]?.id ?? null
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [newestId, props.pendingText])

  const retry = async (id: string) => {
    if (retrying) return
    setRetrying(id)
    const result = await props.onRetry(id)
    setRetrying(null)
    setRetryErrors((errors) => {
      const next = { ...errors }
      if (result.ok || result.error === 'send_failed') delete next[id]
      else next[id] = result.error ?? 'send_failed'
      return next
    })
  }

  if (props.messages.length === 0 && !props.pendingText) {
    return <p data-testid="inbox-thread-empty" className="p-6 text-center text-sm text-muted-foreground">{t('threadEmpty')}</p>
  }
  return (
    <div className="space-y-4 p-4">
      {props.hasOlder ? (
        <div className="flex justify-center">
          <Button type="button" size="sm" variant="ghost" data-testid="inbox-thread-older" disabled={props.loadingOlder} onClick={props.onLoadOlder}>
            {props.loadingOlder ? t('loading') : t('loadOlder')}
          </Button>
        </div>
      ) : null}
      {groupByDay(props.messages).map((group) => (
        <section key={group.day} data-testid={`inbox-day-${group.day}`} aria-label={formatInboxDay(group.day, locale)}>
          <p className="mb-2 text-center text-xs font-medium text-muted-foreground">{formatInboxDay(group.day, locale)}</p>
          <ul className="space-y-2">
            {group.messages.map((m) => (
              <MessageBubble key={m.id} message={m} readOnly={props.readOnly} retrying={retrying === m.id}
                retryError={retryErrors[m.id] ?? null} onRetry={(id) => void retry(id)} />
            ))}
          </ul>
        </section>
      ))}
      {props.pendingText ? <ul><PendingBubble text={props.pendingText} /></ul> : null}
      <div ref={bottom} />
    </div>
  )
}

export function ThreadState({ status, onRetry, onBack }: { status: InboxLoadStatus | 'idle'; onRetry: () => void; onBack: () => void }) {
  const t = useTranslations('inbox')
  const tc = useTranslations('common')
  if (status === 'idle') return <p data-testid="inbox-thread-idle" className="p-6 text-sm text-muted-foreground">{t('pickConversation')}</p>
  if (status === 'loading') return <p data-testid="inbox-thread-loading" className="p-6 text-sm text-muted-foreground">{t('loading')}</p>
  if (status === 'not_found') {
    return (
      <div className="space-y-2 p-6">
        <p data-testid="inbox-thread-not-found" role="alert" className="text-sm text-muted-foreground">{t('threadGone')}</p>
        <Button type="button" size="sm" variant="outline" className="lg:hidden" onClick={onBack}>{t('back')}</Button>
      </div>
    )
  }
  return (
    <div className="space-y-2 p-6">
      <p data-testid="inbox-thread-error" role="alert" className="text-sm text-destructive">{t('threadCouldntLoad')}</p>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>{tc('retry')}</Button>
    </div>
  )
}

export function InboxThreadPanel(props: {
  thread: InboxThreadDto
  messages: InboxMessageDto[]
  hasOlder: boolean
  loadingOlder: boolean
  onLoadOlder: () => void
  composer: { state: ComposerState; dispatch: (a: ComposerAction) => void; submit: (text: string) => void }
  templates: { status: InboxLoadStatus; templates: InboxTemplateDto[] }
  onSendTemplate: (templateId: string, variables: Record<string, string>) => Promise<ActionResult>
  onRetry: (id: string) => Promise<ActionResult>
  onResolve: () => Promise<ActionResult>
  onReopen: () => Promise<ActionResult>
  onOpenMember: () => void
  onBack: () => void
  /** INBOX-002 W2 */
  onAssign: (request: AssignRequest) => Promise<AssignNotice | null>
  assignees: InboxAssigneeOption[] | null
}) {
  const c = props.thread.conversation
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<AssignNotice | null>(null)
  // W2 r2 F6: the notice is about the holder it was shown against; a new holder makes it stale.
  // W2 r3 N4: a lost race stays while someone else holds it, and clears once it is mine or nobody's.
  const clearNotice = useCallback(() => setNotice(null), [])
  useClearOnChange({ showing: notice !== null, key: c.assigneeUserId ?? '', settled: noticeSettled(notice, c) }, clearNotice)
  const assign = async (request: AssignRequest) => {
    if (busy) return
    setBusy(true)
    setNotice(null)
    const result = await props.onAssign(request)
    setBusy(false)
    setNotice(result)
  }
  const run = async (action: () => Promise<ActionResult>) => {
    if (busy) return
    setBusy(true)
    setActionError(null)
    const result = await action()
    setBusy(false)
    if (!result.ok) setActionError(result.error)
  }
  const pendingText = props.composer.state.sending ? props.composer.state.draft : null

  const mode = composerMode(c)
  const composer = {
    none: null,
    locked: <LockedComposer holder={c} raced={props.composer.state.error === 'assigned_to_other'} busy={busy}
      onAssignMe={() => void assign({ kind: 'me', expectedAssigneeUserId: c.assigneeUserId })} />,
    templates: <TemplatePanel templates={props.templates.templates} status={props.templates.status} onSend={props.onSendTemplate} />,
    text: <TextComposer state={props.composer.state} dispatch={props.composer.dispatch} onSubmit={props.composer.submit} />,
  }[mode]

  return (
    <div data-testid="inbox-thread" data-conversation={c.id} data-composer={mode} className="flex h-full min-h-0 flex-col">
      <ThreadHeader conversation={c} busy={busy} actionError={actionError} onBack={props.onBack} onOpenMember={props.onOpenMember}
        onResolve={() => void run(props.onResolve)} onReopen={() => void run(props.onReopen)}
        assignment={<AssignmentBar conversation={c} users={props.assignees} busy={busy} notice={notice} onAssign={(r) => void assign(r)} />} />
      <ThreadBanners conversation={c} busy={busy} onReopen={() => void run(props.onReopen)} />
      <div className="min-h-0 flex-1 overflow-y-auto" data-testid="inbox-thread-messages">
        <Messages messages={props.messages} pendingText={pendingText} hasOlder={props.hasOlder} loadingOlder={props.loadingOlder}
          onLoadOlder={props.onLoadOlder} readOnly={c.resolved} onRetry={props.onRetry} />
      </div>
      {composer}
    </div>
  )
}
