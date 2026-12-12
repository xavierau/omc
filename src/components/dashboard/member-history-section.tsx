'use client'

/**
 * MEM-005: the member panel's History section: everything that happened to
 * the member, newest first, 50 at a time with Load more. Loads on its own so
 * a slow or failed history never holds up the rest of the panel.
 */
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { useMemberHistory } from '@/hooks/use-member-history'
import { historyItemKey } from '@/hooks/member-history-paging'
import { MemberHistoryItemRow } from './member-history-item'

function Line({ testId, children }: { testId: string; children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground" data-testid={testId}>{children}</p>
}

export function MemberHistorySection({ memberId }: { memberId: string }) {
  const t = useTranslations('memberHistory')
  const { state, loadMore, retry } = useMemberHistory(memberId)
  const failed = state.status === 'error' || state.status === 'moreError'
  return (
    <section data-testid="member-history" aria-busy={state.status === 'loading' || state.status === 'loadingMore'}>
      <h3 className="mb-3 text-sm font-semibold">{t('title')}</h3>
      {state.status === 'loading' ? <Line testId="member-history-loading">{t('loading')}</Line> : null}
      {state.status === 'ready' && state.items.length === 0 ? <Line testId="member-history-empty">{t('empty')}</Line> : null}
      {state.items.length > 0 ? (
        <ol className="space-y-3" data-testid="member-history-list">
          {state.items.map((item) => <MemberHistoryItemRow key={historyItemKey(item)} item={item} />)}
        </ol>
      ) : null}
      {failed ? (
        <div className="mt-3 flex items-center justify-between gap-3" data-testid="member-history-error" role="alert">
          <p className="text-sm text-destructive">{t(state.status === 'moreError' ? 'moreError' : 'error')}</p>
          <Button variant="outline" size="sm" onClick={retry}>{t('retry')}</Button>
        </div>
      ) : null}
      {state.nextCursor && !failed ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-4 w-full"
          data-testid="member-history-load-more"
          disabled={state.status === 'loadingMore'}
          onClick={loadMore}
        >
          {state.status === 'loadingMore' ? t('loadingMore') : t('loadMore')}
        </Button>
      ) : null}
    </section>
  )
}
