// INBOX-001 W2e (code review r2 #1, #3): the open thread and the list are polled
// every 10 s after the staff member loaded older pages. Fake servers page like the
// real routes (read-inbox.ts: 50 a page, keyset cursor, thread pages oldest first).
import { describe, it, expect } from 'vitest'
import type { InboxConversationSummaryDto, InboxMessageDto, InboxThreadDto } from '@/application/inbox/inbox-dto'
import {
  listAfterMore,
  listAfterPoll,
  threadAfterOlder,
  threadAfterPoll,
  threadMessages,
  walkListPages,
  type ListWindow,
  type ThreadWindow,
} from '../inbox-paging'

const PAGE = 50
const pad = (n: number) => String(n).padStart(3, '0')
const at = (n: number) => new Date(Date.UTC(2026, 11, 10, 0, 0, n)).toISOString()

/* ---------- thread ---------- */

function message(n: number, patch: Partial<InboxMessageDto> = {}): InboxMessageDto {
  return { id: `m${pad(n)}`, direction: 'in', author: 'diner', staffName: null, type: 'text', text: `#${n}`, purged: false, templateName: null, sentAt: at(n), status: null, statusError: null, retryable: false, media: null, ...patch }
}

function threadServer(count: number) {
  const all: InboxMessageDto[] = Array.from({ length: count }, (_, i) => message(i + 1))
  return {
    all,
    add(n: number) {
      for (let i = 0; i < n; i++) all.push(message(all.length + 1))
    },
    /** GET /api/dashboard/inbox/:id[?before=]: the newest page below the cursor, oldest first. */
    page(before: string | null): InboxThreadDto {
      const below = before === null ? all : all.filter((m) => m.id < before)
      const page = below.slice(-PAGE)
      const olderCursor = below.length > PAGE ? page[0].id : null
      return { conversation: { id: 'c', phone: '+99900000000', contactName: null, memberId: null, memberName: null, unread: 0, awaitingStaff: false, handoffReason: null, resolved: false, window: { state: 'open', closesAt: null, remainingMinutes: 0 }, assigneeUserId: null, assigneeName: null, isMine: false }, messages: page, olderCursor }
    },
  }
}

const ids = (w: ThreadWindow) => threadMessages(w).map((m) => m.id)
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `m${pad(from + i)}`)

describe('AC-R2-1 the thread keeps every message between the older pages and the newest page while polling', () => {
  it('120 messages, load older to the start, then 5 new inbound on poll → all 125 in order, no gap, no duplicate', () => {
    const server = threadServer(120)
    let w = threadAfterPoll(null, server.page(null))
    expect(ids(w)).toEqual(range(71, 120))
    w = threadAfterOlder(w, server.page(w.olderCursor))
    w = threadAfterOlder(w, server.page(w.olderCursor))
    expect(w.olderCursor).toBeNull()
    server.add(5)
    w = threadAfterPoll(w, server.page(null))
    expect(ids(w)).toEqual(range(1, 125))
    expect(new Set(ids(w)).size).toBe(125)
  })

  it('one load older, 5 new on poll → 21..125 with no gap, and the next load older still reaches m001', () => {
    const server = threadServer(120)
    let w = threadAfterPoll(null, server.page(null))
    w = threadAfterOlder(w, server.page(w.olderCursor))
    server.add(5)
    w = threadAfterPoll(w, server.page(null))
    expect(ids(w)).toEqual(range(21, 125))
    w = threadAfterOlder(w, server.page(w.olderCursor))
    expect(ids(w)).toEqual(range(1, 125))
    expect(w.olderCursor).toBeNull()
  })

  it('several polls in a row, 5 new each time → still contiguous', () => {
    const server = threadServer(120)
    let w = threadAfterPoll(null, server.page(null))
    w = threadAfterOlder(w, server.page(w.olderCursor))
    for (let i = 0; i < 4; i++) {
      server.add(5)
      w = threadAfterPoll(w, server.page(null))
    }
    expect(ids(w)).toEqual(range(21, 140))
  })

  it('more than a page arrives between two polls → no gap is ever shown: the thread restarts from the newest page', () => {
    const server = threadServer(120)
    let w = threadAfterPoll(null, server.page(null))
    w = threadAfterOlder(w, server.page(w.olderCursor))
    server.add(60)
    w = threadAfterPoll(w, server.page(null))
    expect(ids(w)).toEqual(range(131, 180))
    w = threadAfterOlder(w, server.page(w.olderCursor))
    expect(ids(w)).toEqual(range(81, 180))
  })

  it('the latest page wins for its own ids (a delivery status on a message still on it)', () => {
    const server = threadServer(120)
    let w = threadAfterPoll(null, server.page(null))
    w = threadAfterOlder(w, server.page(w.olderCursor))
    server.all[119] = message(120, { direction: 'out', author: 'staff', status: 'read' })
    w = threadAfterPoll(w, server.page(null))
    expect(threadMessages(w).find((m) => m.id === 'm120')?.status).toBe('read')
    expect(ids(w)).toEqual(range(21, 120))
  })

  it('without "load older" a poll just shows the newest page and its cursor', () => {
    const server = threadServer(120)
    let w = threadAfterPoll(null, server.page(null))
    server.add(5)
    w = threadAfterPoll(w, server.page(null))
    expect(ids(w)).toEqual(range(76, 125))
    expect(w.olderCursor).toBe('m076')
  })
})

/* ---------- list ---------- */

interface Row {
  id: string
  at: number
  resolved: boolean
}

function summary(row: Row): InboxConversationSummaryDto {
  return { id: row.id, phone: '+99900000000', contactName: null, memberId: null, memberName: null, lastMessageAt: at(row.at), preview: null, chips: { unread: 0, awaitingStaff: false, window: 'open', failed: false, notMember: false, resolved: row.resolved }, assigneeUserId: null, assigneeName: null, isMine: false }
}

/** GET /api/dashboard/inbox?view=open[&before=]: newest first, keyset (lastMessageAt, id). */
function listServer(count: number) {
  const rows: Row[] = Array.from({ length: count }, (_, i) => ({ id: `c${pad(i + 1)}`, at: i + 1, resolved: false }))
  const key = (r: Row) => `${pad(r.at)}|${r.id}`
  const fetches: Array<string | null> = []
  return {
    rows,
    fetches,
    row: (id: string) => rows.find((r) => r.id === id) as Row,
    async fetch(before: string | null) {
      fetches.push(before)
      const open = rows.filter((r) => !r.resolved).sort((a, b) => (key(a) < key(b) ? 1 : -1))
      const below = before === null ? open : open.filter((r) => key(r) < before)
      const page = below.slice(0, PAGE)
      const nextCursor = below.length > PAGE ? key(page[page.length - 1]) : null
      return { status: 200, body: { conversations: page.map(summary), nextCursor } }
    },
  }
}

async function poll(server: ReturnType<typeof listServer>, prev: ListWindow | null): Promise<ListWindow> {
  const walk = await walkListPages((before) => server.fetch(before), prev?.pages ?? 1)
  return listAfterPoll(prev, walk) ?? (prev as ListWindow)
}

async function more(server: ReturnType<typeof listServer>, prev: ListWindow): Promise<ListWindow> {
  const res = await server.fetch(prev.nextCursor)
  return listAfterMore(prev, res.body)
}

const listIds = (w: ListWindow) => w.conversations.map((c) => c.id)

describe('AC-R2-3 after "load more", rows that left the view leave the list on the next poll', () => {
  it('a first-page row resolved under "open" is gone after the next poll; loaded older rows that still match stay', async () => {
    const server = listServer(120)
    let w = await poll(server, null)
    w = await more(server, w)
    expect(w.conversations).toHaveLength(100)
    server.row('c118').resolved = true // on the first page
    w = await poll(server, w)
    expect(listIds(w)).not.toContain('c118')
    expect(listIds(w)).toContain('c021') // the last row of the loaded second page
    expect(w.conversations).toHaveLength(100) // c020 moves up into the two pages
    expect(new Set(listIds(w)).size).toBe(w.conversations.length)
    expect(w.nextCursor).not.toBeNull()
  })

  it('a row on a loaded older page that was resolved (staff opened and resolved it) is gone too', async () => {
    const server = listServer(120)
    let w = await poll(server, null)
    w = await more(server, w)
    server.row('c040').resolved = true // on the second page
    w = await poll(server, w)
    expect(listIds(w)).not.toContain('c040')
    expect(listIds(w)).toContain('c021')
  })

  it('a new message on a loaded older row moves it to the top, once', async () => {
    const server = listServer(120)
    let w = await poll(server, null)
    w = await more(server, w)
    server.row('c030').at = 500
    w = await poll(server, w)
    expect(listIds(w)[0]).toBe('c030')
    expect(listIds(w).filter((id) => id === 'c030')).toHaveLength(1)
  })

  it('"load more" still reaches every row after a poll, in order and without duplicates', async () => {
    const server = listServer(120)
    let w = await poll(server, null)
    w = await more(server, w)
    server.row('c118').resolved = true
    w = await poll(server, w)
    w = await more(server, w)
    expect(w.nextCursor).toBeNull()
    expect(listIds(w)).toEqual(Array.from({ length: 120 }, (_, i) => `c${pad(120 - i)}`).filter((id) => id !== 'c118'))
  })

  it('without "load more" a poll reads one page only', async () => {
    const server = listServer(120)
    let w = await poll(server, null)
    server.fetches.length = 0
    w = await poll(server, w)
    expect(server.fetches).toEqual([null])
    expect(w.conversations).toHaveLength(50)
  })
})
