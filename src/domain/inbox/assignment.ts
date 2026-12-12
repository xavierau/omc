/**
 * INBOX-002 AC-1..AC-4: what the assignment gates answer (migration 115) and
 * which audit action an assignment change is (threat R5).
 *
 *   - A staff send's claim succeeds only when the conversation is open and
 *     unassigned or already the actor's (R3, R4, slice-1 AC-9).
 *   - Assign to me is a compare-and-set on the assignee the user saw (AC-1
 *     take-over, AC-4): it also succeeds while the holder is still that user.
 *   - A refused claim names the holder and writes nothing.
 *   - A reassign / unassign takes any target that is an admin or staff user of
 *     the same restaurant; anyone else is refused with no change (R2).
 */
export type ClaimOutcome =
  | { kind: 'claimed' }
  | { kind: 'taken_over'; previousUserId: string }
  | { kind: 'already_mine' }
  | { kind: 'assigned_to_other'; assigneeUserId: string }
  | { kind: 'resolved' }
  | { kind: 'not_found' }

export interface ClaimRequest {
  actorUserId: string
  /** The assignee the user saw (null = unassigned); a send passes null. */
  expectedUserId: string | null
  /** A staff send's claim: the conversation must be open, and it never takes over. */
  forSend: boolean
}

export type AssignOutcome =
  | { kind: 'assigned'; previousUserId: string | null }
  | { kind: 'unchanged' }
  | { kind: 'invalid_target' }
  | { kind: 'not_found' }

export type AssignmentAuditAction = 'inbox.assign' | 'inbox.reassign' | 'inbox.unassign'

/** The action an explicit change from `from` to `to` records (never called for no change). */
export function assignmentAction(from: string | null, to: string | null): AssignmentAuditAction {
  if (to === null) return 'inbox.unassign'
  return from === null ? 'inbox.assign' : 'inbox.reassign'
}

/** The assign route's body value: the viewer ("me", compare-and-set on the assignee seen), a user id, or null (unassign). */
export type AssignTarget = { kind: 'me'; expectedUserId: string | null } | { kind: 'user'; userId: string } | { kind: 'nobody' }
