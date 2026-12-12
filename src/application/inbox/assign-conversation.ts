/**
 * INBOX-002 W1 AC-1..AC-4: assign to me, reassign, unassign, the claim every
 * staff send makes before the provider call, and the reassign picker.
 *
 *   - "me" is a compare-and-set on the assignee the user saw (R4, AC-1
 *     take-over): it wins on an unassigned conversation, one already the
 *     actor's, or one still held by the expected user; otherwise 409
 *     assigned_to_other with the current holder's name.
 *   - A send's claim (W1 r2 F4) runs after the pending row or retry claim
 *     exists and before the provider call; a refused claim undoes that row or
 *     retry claim, so a refused or failed send never changes the assignee.
 *   - A reassign/unassign target must be an admin or staff user of the same
 *     restaurant, checked in the same SQL statement as the write (R2): 422.
 *   - Every change writes one ids-only audit row with old and new assignee (R5);
 *     a no-op (already mine, unchanged) writes none.
 */
import { assignmentAction, type AssignTarget, type ClaimOutcome } from '@/domain/inbox/assignment'
import { audit, InboxRequestError, notFound, requireKeyring, type InboxActor, type StaffInboxDeps } from './staff-inbox-types'
import { safeErrorText } from './inbox-cipher'

export interface AssignmentDto {
  assigneeUserId: string | null
  assigneeName: string | null
}

/** The picker: ids and display names only, never an email (R2). */
export interface InboxAssigneeDto {
  userId: string
  displayName: string | null
}

async function nameOf(deps: StaffInboxDeps, userId: string | null): Promise<string | null> {
  if (userId === null) return null
  const names = await deps.names.namesFor([userId]).catch(() => new Map<string, string>())
  return names.get(userId) ?? null
}

async function assignedToOther(deps: StaffInboxDeps, holder: string): Promise<InboxRequestError> {
  return new InboxRequestError(409, 'assigned_to_other', { assigneeUserId: holder, assigneeName: await nameOf(deps, holder) })
}

type Won = Extract<ClaimOutcome, { kind: 'claimed' | 'taken_over' }>
type Refused = Extract<ClaimOutcome, { kind: 'assigned_to_other' | 'resolved' | 'not_found' }>

const won = (o: ClaimOutcome): o is Won => o.kind === 'claimed' || o.kind === 'taken_over'
const previousOf = (o: Won): string | null => (o.kind === 'taken_over' ? o.previousUserId : null)

async function refusal(deps: StaffInboxDeps, outcome: Refused): Promise<InboxRequestError> {
  if (outcome.kind === 'assigned_to_other') return assignedToOther(deps, outcome.assigneeUserId)
  if (outcome.kind === 'resolved') return new InboxRequestError(409, 'conversation_resolved')
  return notFound()
}

/** F4: a refused claim takes back the pending row / retry claim; a failed undo is logged (ids only), the refusal stands. */
async function undoRefusedSend(deps: StaffInboxDeps, actor: InboxActor, conversationId: string, undo: () => Promise<boolean>): Promise<void> {
  const error = await undo().then((done) => (done ? null : 'no_row'), safeErrorText)
  if (error) deps.log('error', 'inbox.refused_send_undo_failed', { restaurantId: actor.restaurantId, conversationId, error })
}

/**
 * R3/R4/F4: call AFTER the pending row (or retry claim) exists and BEFORE the
 * provider call; `undo` removes that row (or releases the retry claim) when
 * the claim is refused or fails. Unassigned → the sender becomes the assignee (spec G3).
 */
export async function claimForSend(deps: StaffInboxDeps, actor: InboxActor, conversationId: string, undo: () => Promise<boolean>): Promise<void> {
  const request = { actorUserId: actor.userId, expectedUserId: null, forSend: true }
  const outcome = await deps.assignment.claim(actor.restaurantId, conversationId, request).catch(async (err: unknown) => {
    await undoRefusedSend(deps, actor, conversationId, undo)
    throw err
  })
  if (outcome.kind === 'already_mine') return
  if (won(outcome)) return audit(deps, actor, 'inbox.claim', conversationId, null, { fromUserId: previousOf(outcome), toUserId: actor.userId })
  await undoRefusedSend(deps, actor, conversationId, undo)
  throw await refusal(deps, outcome)
}

async function assignToMe(deps: StaffInboxDeps, actor: InboxActor, conversationId: string, expectedUserId: string | null): Promise<AssignmentDto> {
  const outcome = await deps.assignment.claim(actor.restaurantId, conversationId, { actorUserId: actor.userId, expectedUserId, forSend: false })
  if (won(outcome)) {
    const change = { fromUserId: previousOf(outcome), toUserId: actor.userId }
    await audit(deps, actor, assignmentAction(change.fromUserId, actor.userId), conversationId, null, change)
  } else if (outcome.kind !== 'already_mine') throw await refusal(deps, outcome)
  return { assigneeUserId: actor.userId, assigneeName: await nameOf(deps, actor.userId) }
}

async function assignTo(deps: StaffInboxDeps, actor: InboxActor, conversationId: string, target: string | null): Promise<AssignmentDto> {
  const outcome = await deps.assignment.assign(actor.restaurantId, conversationId, target)
  if (outcome.kind === 'not_found') throw notFound()
  if (outcome.kind === 'invalid_target') throw new InboxRequestError(422, 'invalid_assignee')
  if (outcome.kind === 'assigned') {
    const change = { fromUserId: outcome.previousUserId, toUserId: target }
    await audit(deps, actor, assignmentAction(outcome.previousUserId, target), conversationId, null, change)
  }
  return { assigneeUserId: target, assigneeName: await nameOf(deps, target) }
}

export async function assignInboxConversation(
  deps: StaffInboxDeps,
  actor: InboxActor,
  conversationId: string,
  target: AssignTarget
): Promise<AssignmentDto> {
  requireKeyring(deps)
  if (target.kind === 'me') return assignToMe(deps, actor, conversationId, target.expectedUserId)
  return assignTo(deps, actor, conversationId, target.kind === 'user' ? target.userId : null)
}

export async function listInboxAssignees(deps: StaffInboxDeps, restaurantId: string): Promise<InboxAssigneeDto[]> {
  requireKeyring(deps)
  const ids = await deps.assignment.inboxUserIds(restaurantId)
  const names = ids.length > 0 ? await deps.names.namesFor(ids) : new Map<string, string>()
  return ids.map((userId) => ({ userId, displayName: names.get(userId) ?? null }))
}
