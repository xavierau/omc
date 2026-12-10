/**
 * INBOX-001 W2e (code review r2 #1, #3): how the inbox list and the open thread
 * combine what is already loaded with what a poll brings back. Pure, so the
 * hooks in use-inbox.ts stay thin and the paging rules are tested on their own.
 */
import type { InboxConversationSummaryDto, InboxMessageDto, InboxThreadDto } from '@/application/inbox/inbox-dto'

interface PageResult {
  status: number
  body: unknown
}

/** Keeps every row already loaded, refreshing those the newest page carries, newest first. */
export function mergeConversations(fresh: InboxConversationSummaryDto[], loaded: InboxConversationSummaryDto[], hasOlder: boolean) {
  if (!hasOlder) return fresh
  const ids = new Set(fresh.map((c) => c.id))
  return [...fresh, ...loaded.filter((c) => !ids.has(c.id))]
}

/** Older pages stay when the latest page is polled; the latest page wins for its own ids. Oldest first. */
export function mergeMessages(older: InboxMessageDto[], latest: InboxMessageDto[]) {
  const ids = new Set(latest.map((m) => m.id))
  return [...older.filter((m) => !ids.has(m.id)), ...latest]
}

/* ---------- thread ---------- */

/** The open thread: pages loaded with "load older", and the latest page the poll replaces. */
export interface ThreadWindow {
  older: InboxMessageDto[]
  latest: InboxMessageDto[]
  olderCursor: string | null
}

export function threadMessages(w: ThreadWindow): InboxMessageDto[] {
  return mergeMessages(w.older, w.latest)
}

/**
 * After a poll. Without older pages loaded the newest page is the thread. With
 * them, the previous newest page joins the older pages before the new one
 * replaces it, so nothing between them drops out (review r2 #1). When the new
 * page shares no message with what is loaded (more than a page arrived between
 * two polls), the thread restarts from the newest page rather than show a gap.
 */
export function threadAfterPoll(prev: ThreadWindow | null, fresh: InboxThreadDto): ThreadWindow {
  const restart: ThreadWindow = { older: [], latest: fresh.messages, olderCursor: fresh.olderCursor }
  if (!prev || prev.older.length === 0 || fresh.olderCursor === null) return restart
  const known = threadMessages(prev)
  const knownIds = new Set(known.map((m) => m.id))
  if (!fresh.messages.some((m) => knownIds.has(m.id))) return restart
  const freshIds = new Set(fresh.messages.map((m) => m.id))
  return { older: known.filter((m) => !freshIds.has(m.id)), latest: fresh.messages, olderCursor: prev.olderCursor }
}

export function threadAfterOlder(prev: ThreadWindow, page: InboxThreadDto): ThreadWindow {
  return { ...prev, older: mergeMessages(page.messages, prev.older), olderCursor: page.olderCursor }
}

/* ---------- conversation list ---------- */

/** The list: rows shown, the cursor for "load more", and how many pages the rows span. */
export interface ListWindow {
  conversations: InboxConversationSummaryDto[]
  nextCursor: string | null
  pages: number
}

/** What one poll read: the HTTP status, and on 200 the rows of the first `requested` pages. */
export interface ListWalk extends ListWindow {
  status: number
  requested: number
}

interface ListBody {
  conversations?: InboxConversationSummaryDto[]
  nextCursor?: string | null
}

/**
 * One poll reads again every page already loaded (one request when nothing
 * older was loaded), so a row that left the view anywhere in them is dropped
 * (review r2 #3). Stops early when fewer pages exist now; the first non-200
 * answer is the poll's status.
 */
export async function walkListPages(fetchPage: (before: string | null) => Promise<PageResult>, requested: number): Promise<ListWalk> {
  const rows = new Map<string, InboxConversationSummaryDto>()
  let cursor: string | null = null
  let pages = 0
  while (pages < Math.max(requested, 1)) {
    const res = await fetchPage(cursor)
    if (res.status !== 200) return { status: res.status, conversations: [], nextCursor: null, pages: 0, requested }
    const body = res.body as ListBody | null
    for (const c of body?.conversations ?? []) if (!rows.has(c.id)) rows.set(c.id, c)
    cursor = body?.nextCursor ?? null
    pages += 1
    if (cursor === null) break
  }
  return { status: 200, conversations: [...rows.values()], nextCursor: cursor, pages, requested }
}

/** The list after a poll, or null when the poll is stale (a "load more" landed while it ran). */
export function listAfterPoll(prev: ListWindow | null, walk: ListWalk): ListWindow | null {
  if (prev && prev.pages !== walk.requested) return null
  return { conversations: walk.conversations, nextCursor: walk.nextCursor, pages: walk.pages }
}

export function listAfterMore(prev: ListWindow, page: { conversations: InboxConversationSummaryDto[]; nextCursor: string | null }): ListWindow {
  return { conversations: mergeConversations(prev.conversations, page.conversations, true), nextCursor: page.nextCursor, pages: prev.pages + 1 }
}
