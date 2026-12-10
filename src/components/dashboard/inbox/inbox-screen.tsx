'use client'

/**
 * INBOX-001 W2: /dashboard/inbox. Desktop: list and thread side by side.
 * Phone: the list, or the open thread with a back button. The view and the
 * open conversation live in the URL (?view=&c=), so a reload lands on the same
 * thread. A 503 from the list is "inbox unavailable" (AC-12) and nothing else
 * is fetched or shown.
 */
import { useCallback, useState } from 'react'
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
  useInboxList,
  useInboxTemplates,
  useInboxThread,
  type InboxLoadStatus,
} from '@/hooks/use-inbox'
import { useInboxNow } from '@/hooks/inbox-timing'
import { InboxConversationList, InboxViewTabs } from './inbox-list'
import { InboxThreadPanel, ThreadState } from './inbox-thread'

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

function ThreadColumn({ conversationId, onBack, onChanged }: { conversationId: string; onBack: () => void; onChanged: () => void }) {
  const thread = useInboxThread(conversationId, onChanged)
  const composer = useComposer(thread.sendText)
  const closed = thread.thread?.conversation.window.state === 'closed' && !thread.thread.conversation.resolved
  const templates = useInboxTemplates(closed)
  const [memberOpen, setMemberOpen] = useState(false)

  if (thread.status !== 'ready' || !thread.thread) return <ThreadState status={thread.status} onRetry={() => void thread.reload()} onBack={onBack} />
  return (
    <>
      <InboxThreadPanel thread={thread.thread} messages={thread.messages} hasOlder={thread.hasOlder} loadingOlder={thread.loadingOlder}
        onLoadOlder={() => void thread.loadOlder()} composer={{ ...composer, submit: (text) => void composer.submit(text) }}
        templates={templates} onSendTemplate={thread.sendTemplate} onRetry={thread.retry} onResolve={thread.resolve} onReopen={thread.reopen}
        onOpenMember={() => setMemberOpen(true)} onBack={onBack} />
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
  const list = useInboxList(view)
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
      <div className="grid gap-4 lg:h-[calc(100dvh-11rem)] lg:min-h-[32rem] lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card className={cn('flex min-h-0 flex-col gap-0 overflow-hidden py-0', selectedId && 'hidden lg:flex')} data-testid="inbox-list-panel">
          <div className="border-b border-border p-2"><InboxViewTabs view={view} onChange={(v) => navigate({ view: v })} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.status === 'ready' ? (
              <InboxConversationList conversations={list.conversations} selectedId={selectedId} onSelect={(id) => navigate({ c: id })}
                hasMore={list.hasMore} loadingMore={list.loadingMore} onLoadMore={() => void list.loadMore()} now={now} />
            ) : (
              <div className="p-4"><InboxPageState status={list.status} onRetry={() => void list.reload()} /></div>
            )}
          </div>
        </Card>
        <Card className={cn('flex min-h-0 flex-col gap-0 overflow-hidden py-0', selectedId ? 'h-[calc(100dvh-3rem)] lg:h-auto' : 'hidden lg:flex')} data-testid="inbox-thread-panel">
          {selectedId ? (
            <ThreadColumn key={selectedId} conversationId={selectedId} onBack={() => navigate({ c: null })} onChanged={onChanged} />
          ) : (
            <ThreadState status="idle" onRetry={() => undefined} onBack={() => undefined} />
          )}
        </Card>
      </div>
    </div>
  )
}
