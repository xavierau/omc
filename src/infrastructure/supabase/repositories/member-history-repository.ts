/**
 * MEM-005: Supabase adapter for MemberHistoryReader. Each stream is one
 * bounded query (ORDER BY ts DESC, id DESC LIMIT take) scoped by restaurant
 * and member; no id lists are ever sent (memory
 * principle_postgrest_in_filter_header_overflow). A same-kind tie at the
 * cursor timestamp is read as two queries (ts = at AND id < cursor id, then
 * ts < at) instead of an `.or()`, which the consent scope already uses.
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import type { HistoryItem } from '@/domain/entities/member-history'
import type { HistoryMemberRef, HistoryStreamQuery, MemberHistoryReader } from '@/domain/ports/member-history'
import { cursorBound } from '@/domain/services/member-history-page'
import { HISTORY_STREAMS, type HistoryStream, type StreamFilter } from './member-history-streams'
import type { Row } from './member-history-mappers'

/** E.164 as members.phone stores it; anything else is not put into a filter string. */
const PHONE = /^\+?\d{6,20}$/

function startQuery(table: string, select: string) {
  return createServerSupabaseClient().from(table).select(select)
}

type Query = ReturnType<typeof startQuery>

/** A literal LIKE prefix: escape the wildcards so `_` matches only `_`. */
const likePrefix = (prefix: string) => `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

function applyFilter(query: Query, f: StreamFilter): Query {
  if (f.op === 'is_null') return query.is(f.column, null)
  if (f.op === 'not_prefix') return (f.values ?? []).reduce((q, p) => q.not(f.column, 'like', likePrefix(p)), query)
  if (f.op === 'in') return query.in(f.column, [...(f.values ?? [])])
  return query.not(f.column, 'in', `(${(f.values ?? []).join(',')})`)
}

function scoped(s: HistoryStream, q: HistoryStreamQuery): Query {
  const select = ['id', ...s.columns, ...(s.embed ? [s.embed] : [])].join(', ')
  let query = startQuery(s.table, select).eq('restaurant_id', q.restaurantId).not(s.ts, 'is', null)
  query =
    s.scope === 'member_or_phone' && PHONE.test(q.member.phone)
      ? query.or(`member_id.eq.${q.member.id},phone_e164.eq."${q.member.phone}"`)
      : query.eq('member_id', q.member.id)
  return s.filters.reduce(applyFilter, query)
}

async function run(s: HistoryStream, query: Query, take: number): Promise<HistoryItem[]> {
  const { data, error } = await query.order(s.ts, { ascending: false }).order('id', { ascending: false }).limit(take)
  if (error) throw new Error(`readHistoryStream(${s.kind}/${s.ts}): ${error.code}`)
  return ((data ?? []) as unknown as Row[]).map(s.map)
}

async function readStream(s: HistoryStream, q: HistoryStreamQuery): Promise<HistoryItem[]> {
  const bound = cursorBound(s.kind, q.cursor)
  if (bound.op === 'none') return run(s, scoped(s, q), q.take)
  if (bound.op === 'lte') return run(s, scoped(s, q).lte(s.ts, bound.at), q.take)
  if (bound.op === 'lt') return run(s, scoped(s, q).lt(s.ts, bound.at), q.take)
  const [tied, older] = await Promise.all([
    run(s, scoped(s, q).eq(s.ts, bound.at).lt('id', bound.id), q.take),
    run(s, scoped(s, q).lt(s.ts, bound.at), q.take),
  ])
  return [...tied, ...older]
}

/** 22P02 = not a uuid: a miss, like an unknown or foreign id. */
async function findMember(memberId: string, restaurantId: string): Promise<HistoryMemberRef | null> {
  const { data, error } = await createServerSupabaseClient()
    .from('members')
    .select('id, phone')
    .eq('id', memberId)
    .eq('restaurant_id', restaurantId)
    .maybeSingle()
  if (error?.code === '22P02') return null
  if (error) throw new Error(`findHistoryMember: ${error.code}`)
  return data ? { id: String(data.id), phone: String(data.phone) } : null
}

export const memberHistoryReader: MemberHistoryReader = {
  findMember,
  readStreams: (q) => Promise.all(HISTORY_STREAMS.map((s) => readStream(s, q))),
}
