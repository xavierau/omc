/**
 * INBOX-002 W1 D2 (migration 115): the assignment gates. The claim and the
 * reassign are single SQL functions scoped by restaurant (R1), the target
 * check sits in the same UPDATE (R2), and the picker reads only user ids of
 * the restaurant's admin and staff rows (names come from staffNameLookup).
 * Errors name the operation and the Postgres code only (R10, as slice 1).
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import type { AssignOutcome, ClaimOutcome, ClaimRequest } from '@/domain/inbox/assignment'
import type { InboxAssignmentStore } from '@/domain/ports/staff-inbox'
import { inboxError } from './inbox-message-repository'

type Row = Record<string, unknown>

const firstRow = (data: unknown): Row | null => (Array.isArray(data) ? ((data[0] as Row | undefined) ?? null) : null)
const uuidOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** Maps one inbox_claim_conversation row; anything unexpected reads as not found (never as a claim). */
export function toClaimOutcome(row: Row | null): ClaimOutcome {
  const holder = uuidOrNull(row?.assignee_user_id)
  const previous = uuidOrNull(row?.previous_user_id)
  switch (row?.outcome) {
    case 'claimed':
      return { kind: 'claimed' }
    case 'taken_over':
      return previous ? { kind: 'taken_over', previousUserId: previous } : { kind: 'not_found' }
    case 'already_mine':
      return { kind: 'already_mine' }
    case 'assigned_to_other':
      return holder ? { kind: 'assigned_to_other', assigneeUserId: holder } : { kind: 'not_found' }
    case 'resolved':
      return { kind: 'resolved' }
    default:
      return { kind: 'not_found' }
  }
}

/** Maps one inbox_assign_conversation row; anything unexpected reads as not found (no audit, no change claimed). */
export function toAssignOutcome(row: Row | null): AssignOutcome {
  switch (row?.outcome) {
    case 'assigned':
      return { kind: 'assigned', previousUserId: uuidOrNull(row.previous_user_id) }
    case 'unchanged':
      return { kind: 'unchanged' }
    case 'invalid_target':
      return { kind: 'invalid_target' }
    default:
      return { kind: 'not_found' }
  }
}

async function claim(restaurantId: string, conversationId: string, request: ClaimRequest): Promise<ClaimOutcome> {
  const { data, error } = await createServerSupabaseClient().rpc('inbox_claim_conversation', {
    p_restaurant_id: restaurantId,
    p_conversation_id: conversationId,
    p_actor_user_id: request.actorUserId,
    p_expected_user_id: request.expectedUserId,
    p_for_send: request.forSend,
  })
  if (error) throw inboxError('claim', error)
  return toClaimOutcome(firstRow(data))
}

async function assign(restaurantId: string, conversationId: string, targetUserId: string | null): Promise<AssignOutcome> {
  const { data, error } = await createServerSupabaseClient().rpc('inbox_assign_conversation', {
    p_restaurant_id: restaurantId,
    p_conversation_id: conversationId,
    p_target_user_id: targetUserId,
  })
  if (error) throw inboxError('assign', error)
  return toAssignOutcome(firstRow(data))
}

async function inboxUserIds(restaurantId: string): Promise<string[]> {
  const { data, error } = await createServerSupabaseClient()
    .from('user_tenants')
    .select('user_id')
    .eq('restaurant_id', restaurantId)
    .in('role', ['admin', 'staff'])
    .order('created_at', { ascending: true })
    .limit(200)
  if (error) throw inboxError('assignees', error)
  return (data ?? []).map((r) => (r as Row).user_id).filter((id): id is string => typeof id === 'string')
}

export const inboxAssignmentStore: InboxAssignmentStore = { claim, assign, inboxUserIds }
