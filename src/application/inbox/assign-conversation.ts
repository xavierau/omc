/**
 * INBOX-002 W1 AC-1..AC-4: assign to me, reassign, unassign, the claim every
 * staff send makes before the provider call, and the reassign picker.
 *
 *   - "me" is the race-safe claim (R4): it wins only on an unassigned
 *     conversation (or one already the actor's); otherwise 409
 *     assigned_to_other with the holder's name. Taking over a colleague's
 *     conversation is a reassign naming the target user (own id included).
 *   - A reassign/unassign target must be an admin or staff user of the same
 *     restaurant, checked in the same SQL statement as the write (R2): 422.
 *   - Every change writes one ids-only audit row with old and new assignee (R5);
 *     a no-op (already mine, unchanged) writes none.
 */
import { assignmentAction, type AssignTarget } from '@/domain/inbox/assignment'
import { audit, InboxRequestError, notFound, requireKeyring, type InboxActor, type StaffInboxDeps } from './staff-inbox-types'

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

/** R3/R4: call BEFORE any outbound row or provider call. Unassigned → the sender becomes the assignee (spec G3). */
export async function claimForSend(deps: StaffInboxDeps, actor: InboxActor, conversationId: string): Promise<void> {
  const outcome = await deps.assignment.claim(actor.restaurantId, conversationId, actor.userId)
  if (outcome.kind === 'not_found') throw notFound()
  if (outcome.kind === 'assigned_to_other') throw await assignedToOther(deps, outcome.assigneeUserId)
  if (outcome.kind === 'claimed') await audit(deps, actor, 'inbox.claim', conversationId, null, { fromUserId: null, toUserId: actor.userId })
}

async function assignToMe(deps: StaffInboxDeps, actor: InboxActor, conversationId: string): Promise<AssignmentDto> {
  const outcome = await deps.assignment.claim(actor.restaurantId, conversationId, actor.userId)
  if (outcome.kind === 'not_found') throw notFound()
  if (outcome.kind === 'assigned_to_other') throw await assignedToOther(deps, outcome.assigneeUserId)
  if (outcome.kind === 'claimed') await audit(deps, actor, 'inbox.assign', conversationId, null, { fromUserId: null, toUserId: actor.userId })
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
  if (target.kind === 'me') return assignToMe(deps, actor, conversationId)
  return assignTo(deps, actor, conversationId, target.kind === 'user' ? target.userId : null)
}

export async function listInboxAssignees(deps: StaffInboxDeps, restaurantId: string): Promise<InboxAssigneeDto[]> {
  requireKeyring(deps)
  const ids = await deps.assignment.inboxUserIds(restaurantId)
  const names = ids.length > 0 ? await deps.names.namesFor(ids) : new Map<string, string>()
  return ids.map((userId) => ({ userId, displayName: names.get(userId) ?? null }))
}
