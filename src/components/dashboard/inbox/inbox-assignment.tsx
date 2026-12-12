'use client'

/**
 * INBOX-002 W2 (spec AC-1..AC-4, UI Feedback States): the assignee chip, the
 * thread's assignment bar (Assign to me, reassign picker, unassign, the
 * refusal notice) and the locked composer. Names render as React text only.
 */
import { useTranslations } from 'next-intl'
import { Lock, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { InboxThreadDto } from '@/application/inbox/inbox-dto'
import type { AssignNotice, AssignRequest } from '@/hooks/inbox-assignment'
import type { InboxAssigneeOption } from '@/hooks/use-inbox'
import { assigneeLabel, headerOffersAssignMe, type AssigneeLabel } from './inbox-assignee'

type Conversation = InboxThreadDto['conversation']
type Holder = { assigneeUserId: string | null; assigneeName: string | null; isMine: boolean }

function useLabel() {
  const t = useTranslations('inbox.assign')
  return (label: AssigneeLabel) => (label.key === 'named' ? t('named', { name: label.name }) : t(label.key))
}

/** "Assigned to you" / "Assigned to <name>" / "Unassigned". */
export function AssigneeChip({ holder, testId }: { holder: Holder; testId: string }) {
  const toText = useLabel()
  const label = assigneeLabel(holder)
  const text = toText(label)
  return (
    <span data-testid={testId} data-assignee={label.key} title={text}
      className={cn('inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium',
        label.key === 'you' && 'border-primary/40 bg-primary/10 text-primary',
        label.key === 'unassigned' && 'border-dashed border-border text-muted-foreground',
        (label.key === 'named' || label.key === 'someone') && 'border-border text-foreground')}>
      <UserRound className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{text}</span>
    </span>
  )
}

/** The holder's name for sentences, falling back to "a colleague". */
export function useHolderName() {
  const t = useTranslations('inbox.assign')
  return (name: string | null) => name?.trim() || t('colleague')
}

function Notice({ notice, onRetry, busy }: { notice: AssignNotice; onRetry: (r: AssignRequest) => void; busy: boolean }) {
  const t = useTranslations('inbox.assign')
  const tc = useTranslations('common')
  const holderName = useHolderName()
  if (notice.kind === 'race_lost') {
    return <p data-testid="inbox-assign-notice" data-kind="race_lost" role="alert" className="text-xs text-destructive">{t('raceLost', { name: holderName(notice.name) })}</p>
  }
  const key = notice.request.kind === 'nobody' ? 'unassignFailed' : notice.request.kind === 'user' ? 'reassignFailed' : 'assignFailed'
  return (
    <p data-testid="inbox-assign-notice" data-kind="failed" role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
      <span>{t(key)}</span>
      <Button type="button" size="sm" variant="outline" className="h-7" data-testid="inbox-assign-retry" disabled={busy} onClick={() => onRetry(notice.request)}>{tc('retry')}</Button>
    </p>
  )
}

function ReassignPicker({ c, users, onAssign, busy }: { c: Conversation; users: InboxAssigneeOption[] | null; onAssign: (r: AssignRequest) => void; busy: boolean }) {
  const t = useTranslations('inbox.assign')
  const holderName = useHolderName()
  return (
    <label className="inline-flex min-w-0 items-center">
      <span className="sr-only">{t('reassignLabel')}</span>
      <select data-testid="inbox-reassign-picker" value="" disabled={busy || !users || users.length === 0}
        onChange={(e) => e.target.value && onAssign({ kind: 'user', userId: e.target.value })}
        className="h-8 max-w-[11rem] min-w-0 truncate rounded-md border border-input bg-background px-2 text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50">
        <option value="">{users ? t('reassignLabel') : t('loadingUsers')}</option>
        {(users ?? []).map((u) => (
          <option key={u.userId} value={u.userId} disabled={u.userId === c.assigneeUserId}>
            {holderName(u.displayName)}{u.userId === c.assigneeUserId ? ` (${t('current')})` : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Under the thread header: who holds it and what the viewer can do about it. */
export function AssignmentBar(props: {
  conversation: Conversation
  users: InboxAssigneeOption[] | null
  busy: boolean
  notice: AssignNotice | null
  onAssign: (request: AssignRequest) => void
}) {
  const t = useTranslations('inbox.assign')
  const c = props.conversation
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <AssigneeChip holder={c} testId="inbox-thread-assignee" />
        {headerOffersAssignMe(c) ? (
          <Button type="button" size="sm" variant="outline" className="h-8" data-testid="inbox-assign-me" disabled={props.busy}
            onClick={() => props.onAssign({ kind: 'me', expectedAssigneeUserId: c.assigneeUserId })}>{t('assignMe')}</Button>
        ) : null}
        <ReassignPicker c={c} users={props.users} onAssign={props.onAssign} busy={props.busy} />
        {c.assigneeUserId !== null ? (
          <Button type="button" size="sm" variant="ghost" className="h-8" data-testid="inbox-unassign" disabled={props.busy}
            onClick={() => props.onAssign({ kind: 'nobody' })}>{t('unassign')}</Button>
        ) : null}
      </div>
      {props.notice ? <Notice notice={props.notice} onRetry={props.onAssign} busy={props.busy} /> : null}
    </div>
  )
}

/** Spec AC-3 / G2: a conversation someone else holds. `raced` = my send was just refused (409); the draft is kept. */
export function LockedComposer({ holder, raced, busy, onAssignMe }: { holder: Holder; raced: boolean; busy: boolean; onAssignMe: () => void }) {
  const t = useTranslations('inbox.assign')
  const name = useHolderName()(holder.assigneeName)
  return (
    <div data-testid="inbox-composer-locked" className="space-y-2 border-t border-border bg-muted/40 p-3">
      <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate" title={t('named', { name })}>{t('named', { name })}</span>
      </p>
      {raced ? (
        <p data-testid="inbox-composer-locked-raced" role="alert" className="text-sm text-destructive">{t('raceLost', { name })} {t('draftKept')}</p>
      ) : (
        <p className="text-xs text-muted-foreground">{t('lockedHint', { name })}</p>
      )}
      <div className="flex justify-end">
        <Button type="button" data-testid="inbox-assign-me" disabled={busy} onClick={onAssignMe}>{t('assignMe')}</Button>
      </div>
    </div>
  )
}
