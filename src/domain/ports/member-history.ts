/**
 * MEM-005: reading one member's history. Every query is scoped by restaurant
 * inside the query (memory principle_authorize_by_scoped_query). Supabase
 * adapter: `src/infrastructure/supabase/repositories/member-history-repository.ts`.
 */
import type { HistoryCursor, HistoryItem } from '@/domain/entities/member-history'

export interface HistoryMemberRef {
  id: string
  phone: string
}

export interface HistoryStreamQuery {
  restaurantId: string
  member: HistoryMemberRef
  cursor: HistoryCursor | null
  /** Rows per stream: the page limit + 1, so the merge can tell whether a next page exists. */
  take: number
}

export interface MemberHistoryReader {
  /** The member only when it belongs to this restaurant; a foreign or unknown id is null. */
  findMember(memberId: string, restaurantId: string): Promise<HistoryMemberRef | null>
  /** One list per stream, each the stream's next `take` items after the cursor, newest first. */
  readStreams(q: HistoryStreamQuery): Promise<HistoryItem[][]>
}
