/**
 * MEM-005: one page of a member's history, newest first. The member is
 * resolved by a restaurant-scoped lookup BEFORE any source is read, so a
 * foreign id answers null (404) and reads nothing else.
 */
import type { HistoryCursor, MemberHistoryPage } from '@/domain/entities/member-history'
import type { MemberHistoryReader } from '@/domain/ports/member-history'
import { mergeHistoryPage } from '@/domain/services/member-history-page'

export interface MemberHistoryDeps {
  reader: MemberHistoryReader
}

export interface GetMemberHistoryInput {
  memberId: string
  restaurantId: string
  cursor: HistoryCursor | null
  limit: number
}

export async function getMemberHistory(deps: MemberHistoryDeps, input: GetMemberHistoryInput): Promise<MemberHistoryPage | null> {
  const member = await deps.reader.findMember(input.memberId, input.restaurantId)
  if (!member) return null
  const streams = await deps.reader.readStreams({
    restaurantId: input.restaurantId,
    member,
    cursor: input.cursor,
    take: input.limit + 1,
  })
  return mergeHistoryPage(streams, input.limit)
}
