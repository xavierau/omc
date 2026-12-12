'use client'

/**
 * INBOX-001 W2: /dashboard/inbox. Desktop: list and thread side by side.
 * Phone: the list, or the open thread with a back button. The view and the
 * open conversation live in the URL (?view=&c=), so a reload lands on the same
 * thread. A 503 from the list is "inbox unavailable" (AC-12) and nothing else
 * is fetched or shown.
 * INBOX-002 W2: live updates (use-inbox-live.ts) refetch the list and the open
 * thread; while the channel is down the page says so and keeps the 10 s poll.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { MemberDetailPanel } from '@/components/dashboard/member-detail-panel'
import { cn } from '@/lib/utils'
import { isInboxView, type InboxView } from '@/domain/inbox/inbox-views'
import {
  announceInboxChanged,
  useComposer,
  useInboxAssignees,
  useInboxList,
  useInboxTemplates,
  useInboxThread,
  type InboxAssigneeOption,
  type InboxLoadStatus,
} from '@/hooks/use-inbox'
import { useInboxNow } from '@/hooks/inbox-timing'
import { useInboxLive } from '@/hooks/use-inbox-live'
import { pollPaused, type LiveState } from '@/hooks/inbox-live'
import { useClearOnChange } from '@/hooks/use-clear-on-change'
import { InboxConversationList, InboxViewTabs } from './inbox-list'
import { InboxThreadPanel, ThreadState } from './inbox-thread'
import { composerMode, isStaleAfterChange, refusalKey, refusalSettled } from './inbox-assignee'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function InboxPageState({ status, onRetry }: { status: InboxLoadStatus; onRetry: () => void }) {
  const t = useTranslations('inbox')
  const tc = useTranslations('common')
  if (status === 'loading') return <p data-testid="inbox-loading" className="text-sm text-muted-foreground">{t('loading')}</p>
  if (status === 'unavailable') {
    return (
      <div data-testid="inbox-unavailable" role="alert" className="rounded-md border border-dashed border-border p-6 text-center">
        <p className="text-sm font-medium">{t('unavailableTitle')}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('unavailableHint')}</p>
      </div>
    )
  }
  if (status === 'forbidden') return <p data-testid="inbox-forbidden" role="alert" className="text-sm text-muted-foreground">{t('forbidden')}</p>
  return (
    <div data-testid="inbox-error" role="alert" className="space-y-2">
      <p className="text-sm text-destructive">{t('couldntLoad')}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>{tc('retry')}</Button>
    </div>
  )
}

/** AC-9: shown while the live channel is not connected; the page keeps polling every 10 s meanwhile. */
export function LiveStatus({ state }: { state: LiveState }) {
  const t = useTranslations('inbox')
  if (state !== 'reconnecting') return null
  return (
    <p data-testid="inbox-live-status" data-state={state} role="status" className="rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
      {t('liveReconnecting')}
    </p>
  )
}

interface ThreadColumnProps {
  conversationId: string
  onBack: () => void
  onChanged: () => void
  live: boolean
  cue: number
  /** W2 r2 F8: read once per restaurant by the screen, null until ready. */
  assignees: InboxAssigneeOption[] | null
}

function ThreadColumn({ conversationId, onBack, onChanged, live, cue, assignees }: ThreadColumnProps) {
  const thread = useInboxThread(conversationId, onChanged, { live })
  const composer = useComposer(thread.sendText)
  const mode = thread.thread ? composerMode(thread.thread.conversation) : 'none'
  const templates = useInboxTemplates(mode === 'templates')
  const [memberOpen, setMemberOpen] = useState(false)
  const { reload } = thread
  const { dispatch } = composer
  // A live cue for this conversation: refetch; the draft lives in the composer and is not touched (AC-7).
  const seenCue = useRef(cue)
  useEffect(() => {
    if (cue === seenCue.current) return
    seenCue.current = cue
    void reload()
  }, [cue, reload])
  // W2 r2 F5: a 409 refusal clears only once the conversation changed since it showed (holder or resolved);
  // a failed refresh changes nothing, so the refusal stays. The draft stays either way.
  // W2 r3 N4: and only into a state it no longer describes (mine, reopened), never on the refresh that shows it.
  const clearRefusal = useCallback(() => dispatch({ type: 'clear_error' }), [dispatch])
  const shown = thread.thread?.conversation ?? null
  const { error } = composer.state
  useClearOnChange({ showing: isStaleAfterChange(error), key: shown ? refusalKey(shown) : '', settled: shown ? refusalSettled(error, shown) : false }, clearRefusal)

  if (thread.status !== 'ready' || !thread.thread) return <ThreadState status={thread.status} onRetry={() => void thread.reload()} onBack={onBack} />
  return (
    <>
      <InboxThreadPanel thread={thread.thread} messages={thread.messages} hasOlder={thread.hasOlder} loadingOlder={thread.loadingOlder}
        onLoadOlder={() => void thread.loadOlder()} composer={{ ...composer, submit: (text) => void composer.submit(text) }}
        templates={templates} onSendTemplate={thread.sendTemplate} onRetry={thread.retry} onResolve={thread.resolve} onReopen={thread.reopen}
        onOpenMember={() => setMemberOpen(true)} onBack={onBack}
        onAssign={thread.assign} assignees={assignees} />
      <MemberDetailPanel memberId={thread.thread.conversation.memberId} open={memberOpen} onClose={() => setMemberOpen(false)} />
    </>
  )
}

export function InboxScreen() {
  const t = useTranslations('inbox')
  const router = useRouter()
  const params = useSearchParams()
  const rawView = params.get('view')
  const view: InboxView = isInboxView(rawView) ? rawView : 'open'
  const rawId = params.get('c')
  const selectedId = rawId && UUID.test(rawId) ? rawId : null
  // Live cues (AC-6, AC-7): the list refetches in place; the open thread gets a counter it refetches on.
  const [threadCue, setThreadCue] = useState(0)
  const listReload = useRef<() => Promise<void>>(async () => undefined)
  const onListCue = useCallback(() => void listReload.current(), [])
  const onThreadCue = useCallback(() => setThreadCue((n) => n + 1), [])
  const liveState = useInboxLive({ openConversationId: selectedId, onList: onListCue, onThread: onThreadCue })
  const isLive = pollPaused(liveState)
  const list = useInboxList(view, { live: isLive })
  const assignees = useInboxAssignees(selectedId)
  useEffect(() => {
    listReload.current = list.reload
  }, [list.reload])
  const now = useInboxNow()

  const navigate = useCallback((next: { view?: InboxView; c?: string | null }) => {
    const query = new URLSearchParams()
    const v = next.view ?? view
    if (v !== 'open') query.set('view', v)
    const c = next.c === undefined ? selectedId : next.c
    if (c) query.set('c', c)
    const qs = query.toString()
    router.replace(qs ? `/dashboard/inbox?${qs}` : '/dashboard/inbox', { scroll: false })
  }, [router, view, selectedId])

  const { reload } = list
  const onChanged = useCallback(() => {
    void reload()
    announceInboxChanged()
  }, [reload])

  if (list.status === 'unavailable' || list.status === 'forbidden') {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-foreground">{t('heading')}</h1>
        <InboxPageState status={list.status} onRetry={() => void list.reload()} />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className={cn(selectedId && 'hidden lg:block')}>
        <h1 className="text-2xl font-semibold text-foreground">{t('heading')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
      </div>
      <LiveStatus state={liveState} />
      <div className={cn('grid gap-4 lg:min-h-[32rem] lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]', liveState === 'reconnecting' ? 'lg:h-[calc(100dvh-14.5rem)]' : 'lg:h-[calc(100dvh-11rem)]')}>
        <Card className={cn('flex min-h-0 flex-col gap-0 overflow-hidden py-0', selectedId && 'hidden lg:flex')} data-testid="inbox-list-panel" data-live={liveState}>
          <div className="border-b border-border p-2"><InboxViewTabs view={view} onChange={(v) => navigate({ view: v })} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.status === 'ready' ? (
              <InboxConversationList view={view} conversations={list.conversations} selectedId={selectedId} onSelect={(id) => navigate({ c: id })}
                hasMore={list.hasMore} loadingMore={list.loadingMore} onLoadMore={() => void list.loadMore()} now={now} />
            ) : (
              <div className="p-4"><InboxPageState status={list.status} onRetry={() => void list.reload()} /></div>
            )}
          </div>
        </Card>
        <Card className={cn('flex min-h-0 flex-col gap-0 overflow-hidden py-0', selectedId ? (liveState === 'reconnecting' ? 'h-[calc(100dvh-6.5rem)] lg:h-auto' : 'h-[calc(100dvh-3rem)] lg:h-auto') : 'hidden lg:flex')} data-testid="inbox-thread-panel">
          {selectedId ? (
            <ThreadColumn key={selectedId} conversationId={selectedId} onBack={() => navigate({ c: null })} onChanged={onChanged} live={isLive} cue={threadCue}
              assignees={assignees.status === 'ready' ? assignees.users : null} />
          ) : (
            <ThreadState status="idle" onRetry={() => undefined} onBack={() => undefined} />
          )}
        </Card>
      </div>
    </div>
  )
}
