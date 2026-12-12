/** MEM-005: composition root for the member history use case; tests pass in-memory fakes instead. */
import { memberHistoryReader } from '@/infrastructure/supabase/repositories/member-history-repository'
import type { MemberHistoryDeps } from './get-member-history'

export function memberHistoryDeps(): MemberHistoryDeps {
  return { reader: memberHistoryReader }
}
