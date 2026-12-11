/**
 * INBOX-002 W2 (spec G2, G3, AC-1, AC-3): pure display rules for assignment.
 * Who may type is decided by the server (claim on send, R3); these rules only
 * pick what the screen shows from the server's `isMine` and assignee fields.
 */
import type { InboxThreadDto } from '@/application/inbox/inbox-dto'
import type { AssignNotice } from '@/hooks/inbox-assignment'

type Conversation = Pick<InboxThreadDto['conversation'], 'resolved' | 'assigneeUserId' | 'isMine' | 'window'>

/** What sits under the messages: nothing (resolved), the locked notice, the template panel or the text composer. */
export type ComposerMode = 'none' | 'locked' | 'templates' | 'text'

export function composerMode(c: Conversation): ComposerMode {
  if (c.resolved) return 'none'
  if (c.assigneeUserId !== null && !c.isMine) return 'locked'
  return c.window.state === 'closed' ? 'templates' : 'text'
}

/** The chip: you, a named colleague, a colleague without a name, or nobody. */
export type AssigneeLabel = { key: 'you' } | { key: 'named'; name: string } | { key: 'someone' } | { key: 'unassigned' }

export function assigneeLabel(c: { assigneeUserId: string | null; assigneeName: string | null; isMine: boolean }): AssigneeLabel {
  if (c.assigneeUserId === null) return { key: 'unassigned' }
  if (c.isMine) return { key: 'you' }
  const name = c.assigneeName?.trim()
  return name ? { key: 'named', name } : { key: 'someone' }
}

/** The header's own Assign to me: whenever it is not mine and the locked composer (which carries its own) is not shown. */
export function headerOffersAssignMe(c: Conversation): boolean {
  return !c.isMine && composerMode(c) !== 'locked'
}

/** Composer refusals that a later state change (assigned to me, reopened) makes stale. */
export const STALE_AFTER_CHANGE = ['assigned_to_other', 'conversation_resolved'] as const

export function isStaleAfterChange(error: string | null): boolean {
  return (STALE_AFTER_CHANGE as readonly string[]).includes(error ?? '')
}

/** W2 r2 F5: what such a refusal was shown against: who holds it, and whether it is resolved. */
export function refusalKey(c: Pick<Conversation, 'assigneeUserId' | 'resolved'>): string {
  return `${c.assigneeUserId ?? ''}|${c.resolved}`
}

/** W2 r3 N4: the refusal no longer applies: assigned_to_other once it is mine, conversation_resolved once reopened. */
export function refusalSettled(error: string | null, c: Pick<Conversation, 'isMine' | 'resolved'>): boolean {
  if (error === 'assigned_to_other') return c.isMine
  if (error === 'conversation_resolved') return !c.resolved
  return false
}

/** W2 r3 N4: a lost race no longer applies once it is mine or nobody's; a failed action (Retry) once anything changed (F6). */
export function noticeSettled(notice: AssignNotice | null, c: Pick<Conversation, 'isMine' | 'assigneeUserId'>): boolean {
  if (notice?.kind === 'race_lost') return c.isMine || c.assigneeUserId === null
  return notice !== null
}
