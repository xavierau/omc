/**
 * INBOX-002 AC-1..AC-4: what the assignment gates answer (migration 115) and
 * which audit action an assignment change is (threat R5).
 *
 *   - A claim (Assign to me, or a staff send) succeeds only when the
 *     conversation is unassigned or already the actor's; otherwise it names
 *     the holder and nothing is written (R3, R4).
 *   - A reassign / unassign takes any target that is an admin or staff user of
 *     the same restaurant; anyone else is refused with no change (R2).
 */
export type ClaimOutcome =
  | { kind: 'claimed' }
  | { kind: 'already_mine' }
  | { kind: 'assigned_to_other'; assigneeUserId: string }
  | { kind: 'not_found' }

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

/** The assign route's body value: the viewer ("me", race-safe claim), a user id, or null (unassign). */
export type AssignTarget = { kind: 'me' } | { kind: 'user'; userId: string } | { kind: 'nobody' }
