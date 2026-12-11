/**
 * INBOX-002 W1 on REAL Postgres: this tree's slot database built from
 * migrations 001..115 (scripts/inbox-slot-db.sh; memory
 * project_validate_migrations_on_scratch_db). Proves what an in-memory fake
 * cannot: the claim's row lock (R4), restaurant scoping and the target check
 * in SQL (R1, R2), the live-signal triggers (R6, R8, every trigger branch),
 * grants, RLS and the Realtime publication (R7), the list views (AC-5).
 * R4 also runs through the real routes with the claim answered by this SQL.
 * W1 r2 (code review PR #281): F2 take-over by compare-and-set, F3 surrogate
 * signal key, F4 discard of a refused pending send, F6 resolved race.
 *
 *   . ./.env.worktree && sh scripts/inbox-slot-db.sh up
 *   RUN_SLOT_DB_TESTS=1 INBOX_SLOT_PG_PORT=$((55002 + WT_SLOT * 10)) \
 *     npx vitest run src/infrastructure/supabase/repositories/__tests__/inbox-assignment.slot.db.test.ts
 *
 * Fake data only (+999 phones); cleanup deletes only the rows this run created.
 */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/inbox/staff-inbox-deps', () => ({ staffInboxDeps: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/inbox-switch-repository', () => ({ readInboxSwitch: vi.fn() }))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { readInboxSwitch } from '@/infrastructure/supabase/repositories/inbox-switch-repository'
import type { InboxAssignmentStore } from '@/domain/ports/staff-inbox'
import { fakeStaffInbox, type FakeStaffInbox } from '@/test-utils/fake-staff-inbox'
import { RUN_SLOT_DB, slotSql, slotSqlAs } from '@/test-utils/slot-pg'
import { toAssignOutcome, toClaimOutcome } from '../inbox-assignment-repository'
import { POST as assignRoute } from '@/app/api/dashboard/inbox/[conversationId]/assign/route'
import { POST as sendTextRoute } from '@/app/api/dashboard/inbox/[conversationId]/messages/route'

const d = RUN_SLOT_DB ? describe : describe.skip

const A = randomUUID()
const B = randomUUID()
const OFF = randomUUID()
const X = randomUUID()
const Y = randomUUID()
const Z = randomUUID()
const B_USER = randomUUID()
const GONE = randomUUID()
const USERS = [X, Y, Z, B_USER, GONE]
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`
const SENTINEL = `SENTINEL${randomUUID().slice(0, 8)}`

const svc = (q: string) => slotSqlAs('service_role', q)
const json = async (q: string) => JSON.parse((await svc(q)) || 'null')

/** One inbound message through the slice-1 SQL (as the webhook writes it). */
async function inbound(restaurantId: string, opts: { phone?: string; name?: string; body?: string } = {}) {
  const phone = opts.phone ?? fakePhone()
  const row = await svc(
    `SELECT conversation_id || '|' || message_id FROM record_inbox_inbound('${restaurantId}', '${phone}', '${opts.name ?? 'Diner'}', 'wamid.${randomUUID()}', now(), 'text', '${opts.body ?? 'c2VhbGVk'}', 'k1')`
  )
  const [conversationId, messageId] = row.split('|')
  return { conversationId, messageId, phone }
}

const sqlUuid = (v: string | null) => (v ? `'${v}'` : 'NULL')
/** Assign to me by default (expected null = claim only if unassigned); a send passes forSend. */
const claim = (rid: string, cid: string, actor: string, expected: string | null = null, forSend = false) =>
  json(`SELECT row_to_json(r) FROM inbox_claim_conversation('${rid}', '${cid}', '${actor}', ${sqlUuid(expected)}, ${forSend}) r`)
const assignSql = (rid: string, cid: string, target: string | null) =>
  json(`SELECT row_to_json(r) FROM inbox_assign_conversation('${rid}', '${cid}', ${target ? `'${target}'` : 'NULL'}) r`)
const assigneeOf = (cid: string) => slotSql(`SELECT coalesce(assigned_user_id::text, 'null') FROM inbox_conversations WHERE id = '${cid}'`)
const signal = (cid: string) => slotSql(`SELECT coalesce((SELECT row_to_json(s)::text FROM inbox_live_signals s WHERE conversation_id = '${cid}'), 'none')`)
const signalKindAt = async (cid: string) => {
  const raw = await signal(cid)
  return raw === 'none' ? null : (JSON.parse(raw) as { kind: string; changed_at: string })
}

/** The real SQL behind the assignment port, through the repository's own row mappers. */
const sqlAssignment: InboxAssignmentStore = {
  claim: async (rid, cid, req) => toClaimOutcome(await claim(rid, cid, req.actorUserId, req.expectedUserId, req.forSend)),
  assign: async (rid, cid, target) => toAssignOutcome(await assignSql(rid, cid, target)),
  inboxUserIds: async () => [],
}

d('INBOX-002 W1 assignment + live signals on the slot Postgres', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    await slotSql(`INSERT INTO auth.users (id) VALUES ${USERS.map((u) => `('${u}')`).join(', ')}`)
    await slotSql(
      `INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ${[A, B, OFF].map((r) => `('${r}', 'INBOX-002', 'inbox002-${r}', '+85230000000')`).join(', ')}`
    )
    await slotSql(`INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('${A}', 'INBOX-002 test'), ('${B}', 'INBOX-002 test')`)
    await slotSql(
      `INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES ('${X}', '${A}', 'staff'), ('${Y}', '${A}', 'admin'), ('${Z}', '${A}', 'staff'), ('${GONE}', '${A}', 'staff'), ('${B_USER}', '${B}', 'admin')`
    )
  })

  afterAll(async () => {
    await slotSql(`DELETE FROM restaurants WHERE id IN ('${A}', '${B}', '${OFF}')`)
    await slotSql(`DELETE FROM auth.users WHERE id IN (${USERS.map((u) => `'${u}'`).join(', ')})`)
  })

  describe('AC-SCHEMA migration 115 applied on top of 001..114', () => {
    it('AC-SCHEMA columns, table, functions and triggers exist with the planned shape', async () => {
      expect(await slotSql(`SELECT string_agg(column_name || ':' || data_type, ',' ORDER BY column_name) FROM information_schema.columns WHERE table_name = 'inbox_conversations' AND column_name LIKE 'assigned%'`)).toBe(
        'assigned_at:timestamp with time zone,assigned_user_id:uuid'
      )
      expect(await slotSql(`SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name = 'inbox_live_signals'`)).toBe(
        'id,conversation_id,restaurant_id,kind,changed_at'
      )
      expect(await slotSql(`SELECT string_agg(tgname, ',' ORDER BY tgname) FROM pg_trigger WHERE tgname LIKE 'inbox_%live_signal'`)).toBe(
        'inbox_conversations_live_signal,inbox_messages_live_signal'
      )
    })
  })

  describe('R4 the claim: one conditional UPDATE under the row lock', () => {
    it('R4 a claim that arrives while another holds the row waits, then reads the winner (assigned_to_other)', async () => {
      const { conversationId: c } = await inbound(A)
      const holder = slotSql(`BEGIN; SELECT outcome FROM inbox_claim_conversation('${A}', '${c}', '${Y}', NULL, FALSE); SELECT pg_sleep(0.8); COMMIT;`)
      await new Promise((r) => setTimeout(r, 200))
      const started = Date.now()
      const loser = await claim(A, c, Z)
      const waited = Date.now() - started
      expect(await holder).toContain('claimed')
      expect(loser).toEqual({ outcome: 'assigned_to_other', assignee_user_id: Y, previous_user_id: Y })
      expect(waited).toBeGreaterThan(300)
      expect(await assigneeOf(c)).toBe(Y)
    })

    it('R4 eight parallel claims by different users on one unassigned conversation → exactly one claimed', async () => {
      const { conversationId: c } = await inbound(A)
      const actors = Array.from({ length: 8 }, (_, i) => [X, Y, Z][i % 3])
      const results = await Promise.all(actors.map((u) => claim(A, c, u)))
      const winners = results.filter((r) => r.outcome === 'claimed')
      expect(winners).toHaveLength(1)
      const holder = await assigneeOf(c)
      expect(results.every((r) => r.outcome === 'claimed' || r.outcome === 'already_mine' || r.assignee_user_id === holder)).toBe(true)
    })

    it('R4/R3 claim-or-verify: unassigned → claimed; mine → already_mine (no write); other → assigned_to_other, row unchanged', async () => {
      const { conversationId: c } = await inbound(A)
      expect(await claim(A, c, X)).toEqual({ outcome: 'claimed', assignee_user_id: X, previous_user_id: null })
      const at = await slotSql(`SELECT assigned_at FROM inbox_conversations WHERE id = '${c}'`)
      expect(await claim(A, c, X)).toEqual({ outcome: 'already_mine', assignee_user_id: X, previous_user_id: X })
      expect(await slotSql(`SELECT assigned_at FROM inbox_conversations WHERE id = '${c}'`)).toBe(at)
      expect((await claim(A, c, Y)).outcome).toBe('assigned_to_other')
      expect(await assigneeOf(c)).toBe(X)
    })
  })

  describe('R4 through the real routes: the SQL decides, the app sends once', () => {
    let world: FakeStaffInbox
    const url = (path: string) => `http://localhost/api/dashboard/inbox${path}`
    const post = (path: string, body: unknown) => new NextRequest(url(path), { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    const p = (conversationId: string) => ({ params: Promise.resolve({ conversationId }) })
    const as = (userId: string) => vi.mocked(getTenantContext).mockResolvedValueOnce({ userId, restaurantId: A, role: 'staff', tenantStatus: 'active' })

    beforeEach(() => {
      world = fakeStaffInbox()
      world.deps.assignment = sqlAssignment
      vi.mocked(staffInboxDeps).mockImplementation(() => world.deps)
      vi.mocked(readInboxSwitch).mockResolvedValue(true)
    })

    async function sharedConversation() {
      const { conversationId, phone } = await inbound(A)
      world.addConversation(A, { id: conversationId, phoneE164: phone })
      return conversationId
    }

    it('R4 two parallel first sends (Y, Z) → exactly one provider call, one 200, one 409 naming the winner, one claim audit row', async () => {
      const c = await sharedConversation()
      let release!: () => void
      world.gate = new Promise((r) => (release = r))
      as(Y)
      const first = sendTextRoute(post(`/${c}/messages`, { text: 'from Y' }), p(c))
      as(Z)
      const second = sendTextRoute(post(`/${c}/messages`, { text: 'from Z' }), p(c))
      const loserFirst = await Promise.race([first, second])
      release()
      const results = await Promise.all([first, second])
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      expect(loserFirst.status).toBe(409)
      expect(world.calls).toHaveLength(1)
      const winner = await assigneeOf(c)
      expect([Y, Z]).toContain(winner)
      expect((await loserFirst.json()).assigneeUserId).toBe(winner)
      expect(world.audit.filter((a) => a.action === 'inbox.claim')).toEqual([expect.objectContaining({ actorUserId: winner, assignment: { fromUserId: null, toUserId: winner } })])
      expect(world.messages.filter((m) => m.kind === 'out')).toHaveLength(1)
    })

    it('R4 two parallel Assign to me → one 200, one 409, exactly one audit row', async () => {
      const c = await sharedConversation()
      as(Y)
      const first = assignRoute(post(`/${c}/assign`, { userId: 'me' }), p(c))
      as(Z)
      const second = assignRoute(post(`/${c}/assign`, { userId: 'me' }), p(c))
      const results = await Promise.all([first, second])
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      expect(world.audit).toHaveLength(1)
      expect(world.audit[0]).toMatchObject({ action: 'inbox.assign', assignment: { fromUserId: null, toUserId: await assigneeOf(c) } })
    })
  })

  describe('F2 Assign to me: compare-and-set on the assignee the user saw, in SQL', () => {
    it('F2 expected = holder → taken_over (previous named), then a stale expected → assigned_to_other naming the new holder', async () => {
      const { conversationId: c } = await inbound(A)
      await claim(A, c, X)
      expect(await claim(A, c, Y, X)).toEqual({ outcome: 'taken_over', assignee_user_id: Y, previous_user_id: X })
      expect(await assigneeOf(c)).toBe(Y)
      expect(await assignSql(A, c, Z)).toEqual({ outcome: 'assigned', previous_user_id: Y })
      expect(await claim(A, c, Y, X)).toEqual({ outcome: 'assigned_to_other', assignee_user_id: Z, previous_user_id: Z })
      expect(await assigneeOf(c)).toBe(Z)
    })

    it('F2 eight parallel take-overs with the same expected holder → exactly one taken_over; the rest name the winner', async () => {
      const { conversationId: c } = await inbound(A)
      await claim(A, c, X)
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => claim(A, c, [Y, Z][i % 2], X)))
      const holder = await assigneeOf(c)
      expect(results.filter((r) => r.outcome === 'taken_over')).toHaveLength(1)
      expect(results.every((r) => r.outcome === 'taken_over' || r.outcome === 'already_mine' || (r.outcome === 'assigned_to_other' && r.assignee_user_id === holder))).toBe(true)
    })

    it('F2 expected null on unassigned → claimed; a send never takes over even if given an expected holder', async () => {
      const { conversationId: c } = await inbound(A)
      expect((await claim(A, c, X, null)).outcome).toBe('claimed')
      expect(await claim(A, c, Y, X, true)).toEqual({ outcome: 'assigned_to_other', assignee_user_id: X, previous_user_id: X })
      expect(await assigneeOf(c)).toBe(X)
    })

    it('F2 two parallel take-overs through the real assign route → one 200, one 409 naming the winner, one inbox.reassign row', async () => {
      const { conversationId: c, phone } = await inbound(A)
      await claim(A, c, X)
      const world = fakeStaffInbox()
      world.deps.assignment = sqlAssignment
      world.addConversation(A, { id: c, phoneE164: phone })
      vi.mocked(staffInboxDeps).mockImplementation(() => world.deps)
      vi.mocked(readInboxSwitch).mockResolvedValue(true)
      const req = () => new NextRequest(`http://localhost/api/dashboard/inbox/${c}/assign`, { method: 'POST', body: JSON.stringify({ userId: 'me', expectedAssigneeUserId: X }), headers: { 'content-type': 'application/json' } })
      const ctx = { params: Promise.resolve({ conversationId: c }) }
      vi.mocked(getTenantContext).mockResolvedValueOnce({ userId: Y, restaurantId: A, role: 'staff', tenantStatus: 'active' })
      const first = assignRoute(req(), ctx)
      vi.mocked(getTenantContext).mockResolvedValueOnce({ userId: Z, restaurantId: A, role: 'staff', tenantStatus: 'active' })
      const second = assignRoute(req(), ctx)
      const results = await Promise.all([first, second])
      const winner = await assigneeOf(c)
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      expect((await results.find((r) => r.status === 409)!.json()).assigneeUserId).toBe(winner)
      expect(world.audit).toEqual([expect.objectContaining({ action: 'inbox.reassign', actorUserId: winner, assignment: { fromUserId: X, toUserId: winner } })])
    })
  })

  describe('F6 / F4 a send on a conversation resolved meanwhile; discarding the pending row', () => {
    it('F6 the send claim on a resolved conversation → resolved, nothing written (even for the assignee)', async () => {
      const { conversationId: c } = await inbound(A)
      await svc(`SELECT resolve_inbox_conversation('${A}', '${c}', '${X}')`)
      expect(await claim(A, c, X, null, true)).toEqual({ outcome: 'resolved', assignee_user_id: null, previous_user_id: null })
      expect(await assigneeOf(c)).toBe('null')
      await svc(`SELECT reopen_inbox_conversation('${A}', '${c}')`)
      await claim(A, c, X, null, true)
      await svc(`SELECT resolve_inbox_conversation('${A}', '${c}', '${X}')`)
      expect((await claim(A, c, X, null, true)).outcome).toBe('resolved')
      expect((await claim(A, c, Y, null, false)).outcome).toBe('assigned_to_other')
    })

    it('F6 through the real send route: resolved in SQL after the app saw it open → 409 conversation_resolved, provider got nothing, pending row discarded', async () => {
      const { conversationId: c, phone } = await inbound(A)
      const world = fakeStaffInbox()
      world.deps.assignment = sqlAssignment
      world.addConversation(A, { id: c, phoneE164: phone })
      vi.mocked(staffInboxDeps).mockImplementation(() => world.deps)
      vi.mocked(readInboxSwitch).mockResolvedValue(true)
      await svc(`SELECT resolve_inbox_conversation('${A}', '${c}', '${X}')`)
      vi.mocked(getTenantContext).mockResolvedValueOnce({ userId: Y, restaurantId: A, role: 'staff', tenantStatus: 'active' })
      const res = await sendTextRoute(new NextRequest(`http://localhost/api/dashboard/inbox/${c}/messages`, { method: 'POST', body: JSON.stringify({ text: 'late' }), headers: { 'content-type': 'application/json' } }), { params: Promise.resolve({ conversationId: c }) })
      expect([res.status, await res.json()]).toEqual([409, { error: 'conversation_resolved' }])
      expect(world.calls).toEqual([])
      expect(world.messages.filter((m) => m.kind === 'out')).toEqual([])
      expect(world.audit).toEqual([])
      expect(await assigneeOf(c)).toBe('null')
    })

    it('F4 discard_inbox_staff_send: removes only a pending staff row, moves the last-message pointer back, signals message', async () => {
      const { conversationId: c, messageId: inboundId } = await inbound(A)
      const pending = await svc(`SELECT record_inbox_staff_send('${A}', '${c}', '${X}', now(), NULL, 'text', 'eA==', 'k1', NULL, 'pending', NULL)`)
      expect(await slotSql(`SELECT last_message_id FROM inbox_conversations WHERE id = '${c}'`)).toBe(pending)
      await slotSql(`UPDATE inbox_live_signals SET kind = 'state', changed_at = now() - interval '1 minute' WHERE conversation_id = '${c}'`)
      expect(await svc(`SELECT discard_inbox_staff_send('${B}', '${pending}')`)).toBe('f')
      expect(await svc(`SELECT discard_inbox_staff_send('${A}', '${pending}')`)).toBe('t')
      expect(await slotSql(`SELECT count(*) FROM inbox_messages WHERE id = '${pending}'`)).toBe('0')
      expect(await slotSql(`SELECT last_message_id || '|' || (last_message_at = (SELECT sent_at FROM inbox_messages WHERE id = '${inboundId}')) FROM inbox_conversations WHERE id = '${c}'`)).toBe(`${inboundId}|true`)
      expect((await signalKindAt(c))?.kind).toBe('message')
      const sent = await svc(`SELECT record_inbox_staff_send('${A}', '${c}', '${X}', now(), NULL, 'text', 'eA==', 'k1', NULL, 'pending', NULL)`)
      await svc(`SELECT finish_inbox_staff_send('${A}', '${sent}', 'sent', 'wamid.${randomUUID()}', NULL)`)
      expect(await svc(`SELECT discard_inbox_staff_send('${A}', '${sent}')`)).toBe('f')
      expect(await svc(`SELECT discard_inbox_staff_send('${A}', '${inboundId}')`)).toBe('f')
      expect(await slotSql(`SELECT count(*) FROM inbox_messages WHERE id IN ('${sent}', '${inboundId}')`)).toBe('2')
    })
  })

  describe('F3 the signal table key is a random surrogate, so a Realtime DELETE event names no conversation', () => {
    it('F3 primary key = id (not conversation_id), conversation_id unique, REPLICA IDENTITY DEFAULT', async () => {
      expect(await slotSql(`SELECT string_agg(a.attname, ',') FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = 'inbox_live_signals'::regclass AND i.indisprimary`)).toBe('id')
      expect(await slotSql(`SELECT count(*) FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = 'inbox_live_signals'::regclass AND i.indisunique AND NOT i.indisprimary AND a.attname = 'conversation_id' AND i.indnatts = 1`)).toBe('1')
      expect(await slotSql(`SELECT relreplident FROM pg_class WHERE relname = 'inbox_live_signals'`)).toBe('d')
    })

    it('F3 deleting a conversation (retention) removes its signal row by cascade; the id is not the conversation id', async () => {
      const { conversationId: c } = await inbound(A)
      const sig = JSON.parse(await signal(c))
      expect(sig.id).not.toBe(c)
      await slotSql(`DELETE FROM inbox_conversations WHERE id = '${c}'`)
      expect(await slotSql(`SELECT count(*) FROM inbox_live_signals WHERE conversation_id = '${c}' OR id = '${sig.id}'`)).toBe('0')
    })
  })

  describe('R1 / R2 scoping and the target check, in SQL', () => {
    it("R1 restaurant B's id on A's conversation: claim and assign → not_found, row unchanged", async () => {
      const { conversationId: c } = await inbound(A)
      await claim(A, c, X)
      expect(await claim(B, c, B_USER)).toEqual({ outcome: 'not_found', assignee_user_id: null, previous_user_id: null })
      expect(await assignSql(B, c, B_USER)).toEqual({ outcome: 'not_found', previous_user_id: null })
      expect(await assignSql(B, c, null)).toEqual({ outcome: 'not_found', previous_user_id: null })
      expect(await assigneeOf(c)).toBe(X)
    })

    it('R2 target in another restaurant or unknown → invalid_target, no change; same-restaurant admin/staff → assigned', async () => {
      const { conversationId: c } = await inbound(A)
      expect(await assignSql(A, c, B_USER)).toEqual({ outcome: 'invalid_target', previous_user_id: null })
      expect(await assignSql(A, c, randomUUID())).toEqual({ outcome: 'invalid_target', previous_user_id: null })
      expect(await assigneeOf(c)).toBe('null')
      expect(await assignSql(A, c, Y)).toEqual({ outcome: 'assigned', previous_user_id: null })
      expect(await assignSql(A, c, Y)).toEqual({ outcome: 'unchanged', previous_user_id: Y })
      expect(await assignSql(A, c, Z)).toEqual({ outcome: 'assigned', previous_user_id: Y })
      expect(await assignSql(A, c, null)).toEqual({ outcome: 'assigned', previous_user_id: Z })
      expect(await assigneeOf(c)).toBe('null')
    })

    it('D1 deleting the auth user unassigns (ON DELETE SET NULL)', async () => {
      const { conversationId: c } = await inbound(A)
      await claim(A, c, GONE)
      await slotSql(`DELETE FROM auth.users WHERE id = '${GONE}'`)
      expect(await assigneeOf(c)).toBe('null')
    })
  })

  describe('AC-5 list views in SQL', () => {
    it("AC-5 mine / unassigned (open only); the slice-1 five-argument call still works", async () => {
      const R = randomUUID()
      await slotSql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${R}', 'v', 'inbox002-${R}', '+85230000000'); INSERT INTO inbox_enabled_restaurants (restaurant_id) VALUES ('${R}'); INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES ('${X}', '${R}', 'staff'), ('${Y}', '${R}', 'staff')`)
      try {
        const mine = (await inbound(R)).conversationId
        const theirs = (await inbound(R)).conversationId
        const free = (await inbound(R)).conversationId
        const resolvedMine = (await inbound(R)).conversationId
        await claim(R, mine, X)
        await claim(R, theirs, Y)
        await claim(R, resolvedMine, X)
        await svc(`SELECT resolve_inbox_conversation('${R}', '${resolvedMine}', '${X}')`)
        const view = (v: string, actor: string | null) =>
          svc(`SELECT coalesce(string_agg(id::text, ','), '') FROM list_inbox_conversations('${R}', '${v}', NULL, NULL, 50, ${actor ? `'${actor}'` : 'NULL'})`)
        expect(await view('mine', X)).toBe(mine)
        expect(await view('mine', Y)).toBe(theirs)
        expect(await view('mine', null)).toBe('')
        expect(await view('unassigned', X)).toBe(free)
        expect(await svc(`SELECT assigned_user_id FROM list_inbox_conversations('${R}', 'open', NULL, NULL, 50, NULL) WHERE id = '${mine}'`)).toBe(X)
        const legacy = await svc(`SELECT count(*) FROM list_inbox_conversations(p_restaurant_id => '${R}', p_view => 'open', p_before_at => NULL, p_before_id => NULL, p_limit => 50)`)
        expect(legacy).toBe('3')
      } finally {
        await slotSql(`DELETE FROM restaurants WHERE id = '${R}'`)
      }
    })
  })

  describe('R6 / R8 the live signal: ids only, one row per conversation, every trigger branch', () => {
    it('R6 a write carrying a sentinel body, phone and contact name → the signal row holds none of them, nor the message id', async () => {
      const phone = `+999${SENTINEL.replace(/\D/g, '').padEnd(9, '7').slice(0, 9)}`
      const { conversationId: c, messageId } = await inbound(A, { phone, name: `${SENTINEL}-name`, body: `${SENTINEL}-body` })
      const raw = await signal(c)
      expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['changed_at', 'conversation_id', 'id', 'kind', 'restaurant_id'])
      for (const secret of [SENTINEL, phone, phone.slice(1), messageId]) expect(raw).not.toContain(secret)
      expect(JSON.parse(raw)).toMatchObject({ conversation_id: c, restaurant_id: A, kind: 'message' })
    })

    it('R8 fifty writes to one conversation leave exactly one signal row', async () => {
      const { conversationId: c, phone } = await inbound(A)
      for (let i = 0; i < 49; i++) await inbound(A, { phone })
      expect(await slotSql(`SELECT count(*) FROM inbox_messages WHERE conversation_id = '${c}'`)).toBe('50')
      expect(await slotSql(`SELECT count(*) FROM inbox_live_signals WHERE conversation_id = '${c}'`)).toBe('1')
    })

    it('R8 a restaurant with the inbox off gets no signal row (inbound, claim, resolve)', async () => {
      const { conversationId: c } = await inbound(OFF)
      await claim(OFF, c, X)
      await svc(`SELECT resolve_inbox_conversation('${OFF}', '${c}', '${X}')`)
      expect(await slotSql(`SELECT count(*) FROM inbox_live_signals WHERE restaurant_id = '${OFF}'`)).toBe('0')
    })

    it('R8 every trigger branch: message, status, assignment, state (resolve, reopen, read, handover, name); no-ops write nothing', async () => {
      const { conversationId: c, messageId, phone } = await inbound(A)
      const step = async (label: string, q: string | null, expected: string | 'unchanged') => {
        const before = await signalKindAt(c)
        if (q) await svc(q)
        const after = await signalKindAt(c)
        if (expected === 'unchanged') expect({ label, after }).toEqual({ label, after: before })
        else {
          expect({ label, kind: after?.kind }).toEqual({ label, kind: expected })
          expect(new Date(after!.changed_at).getTime(), label).toBeGreaterThan(new Date(before!.changed_at).getTime())
        }
      }
      expect((await signalKindAt(c))?.kind).toBe('message')
      await step('second inbound (conversation row moves too)', `SELECT 1 FROM record_inbox_inbound('${A}', '${phone}', 'Diner', 'wamid.${randomUUID()}', now(), 'text', 'eA==', 'k1')`, 'message')
      const out = await svc(`SELECT record_inbox_staff_send('${A}', '${c}', '${X}', now(), NULL, 'text', 'eA==', 'k1', NULL, 'pending', NULL)`)
      expect((await signalKindAt(c))?.kind).toBe('message')
      await step('staff send finished (status + handover in one txn)', `SELECT finish_inbox_staff_send('${A}', '${out}', 'sent', 'wamid.${randomUUID()}', NULL)`, 'status')
      await step('delivery receipt', `UPDATE inbox_messages SET status = 'delivered' WHERE id = '${out}'`, 'status')
      await step('claim', `SELECT 1 FROM inbox_claim_conversation('${A}', '${c}', '${X}', NULL, TRUE)`, 'assignment')
      await step('claim again (already mine)', `SELECT 1 FROM inbox_claim_conversation('${A}', '${c}', '${X}', NULL, TRUE)`, 'unchanged')
      await step('reassign', `SELECT 1 FROM inbox_assign_conversation('${A}', '${c}', '${Y}')`, 'assignment')
      await step('mark read', `SELECT mark_inbox_read('${A}', '${c}', '${messageId}')`, 'state')
      await step('resolve', `SELECT resolve_inbox_conversation('${A}', '${c}', '${Y}')`, 'state')
      await step('reopen', `SELECT reopen_inbox_conversation('${A}', '${c}')`, 'state')
      await step('handover', `SELECT set_inbox_handover('${A}', '${phone}', 'keyword')`, 'state')
      await step('contact name', `UPDATE inbox_conversations SET contact_name = 'Renamed' WHERE id = '${c}'`, 'state')
      await step('body purge (no status column)', `UPDATE inbox_messages SET body_ciphertext = NULL, body_key_id = NULL, body_purged_at = now() WHERE id = '${messageId}'`, 'unchanged')
      await step('unrelated conversation column', `UPDATE inbox_conversations SET resolved_by_user_id = resolved_by_user_id WHERE id = '${c}'`, 'unchanged')
      await step('retry claim column only', `UPDATE inbox_messages SET retry_claimed_at = now() WHERE id = '${out}'`, 'unchanged')
    })

    it('R8 several changes in one transaction keep the most telling kind (assignment > message > status > state)', async () => {
      const { conversationId: c, phone } = await inbound(A)
      await svc(`SELECT 1 FROM inbox_claim_conversation('${A}', '${c}', '${X}', NULL, FALSE); SELECT 1 FROM record_inbox_inbound('${A}', '${phone}', 'D', 'wamid.${randomUUID()}', now(), 'text', 'eA==', 'k1'); SELECT mark_inbox_read('${A}', '${c}', (SELECT id FROM inbox_messages WHERE conversation_id = '${c}' ORDER BY arrival_seq DESC LIMIT 1))`)
      expect((await signalKindAt(c))?.kind).toBe('assignment')
    })
  })

  describe('R7 who can read the signal table: RLS, grants, publication', () => {
    it('R7 an authenticated user of B reads 0 of A; a user of A reads them; anon is refused; a removed user reads 0', async () => {
      const { conversationId: c } = await inbound(A)
      const count = (role: 'authenticated' | 'anon', sub: string | null) =>
        slotSqlAs(role, `SELECT count(*) FROM inbox_live_signals WHERE restaurant_id = '${A}' AND conversation_id = '${c}'`, sub)
      expect(await count('authenticated', B_USER)).toBe('0')
      expect(await count('authenticated', X)).toBe('1')
      expect(await count('authenticated', randomUUID())).toBe('0')
      await expect(count('anon', null)).rejects.toThrow(/permission denied/)
      await slotSql(`DELETE FROM user_tenants WHERE user_id = '${Z}' AND restaurant_id = '${A}'`)
      try {
        expect(await count('authenticated', Z)).toBe('0')
      } finally {
        await slotSql(`INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES ('${Z}', '${A}', 'staff')`)
      }
    })

    it('R7 INSERT, UPDATE and DELETE as authenticated (even for their own restaurant) are denied', async () => {
      const { conversationId: c } = await inbound(A)
      const other = (await inbound(A)).conversationId
      await slotSql(`DELETE FROM inbox_live_signals WHERE conversation_id = '${other}'`)
      for (const q of [
        `INSERT INTO inbox_live_signals (conversation_id, restaurant_id, kind) VALUES ('${other}', '${A}', 'message')`,
        `UPDATE inbox_live_signals SET kind = 'state' WHERE conversation_id = '${c}'`,
        `DELETE FROM inbox_live_signals WHERE conversation_id = '${c}'`,
      ]) {
        await expect(slotSqlAs('authenticated', q, X), q).rejects.toThrow(/permission denied/)
      }
      expect(await signal(other)).toBe('none')
    })

    it('R7 the table is in the supabase_realtime publication; RLS is on with exactly one SELECT policy', async () => {
      expect(await slotSql(`SELECT count(*) FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'inbox_live_signals'`)).toBe('1')
      expect(await slotSql(`SELECT relrowsecurity FROM pg_class WHERE relname = 'inbox_live_signals'`)).toBe('t')
      expect(await slotSql(`SELECT string_agg(policyname || ':' || cmd || ':' || array_to_string(roles, '|'), ',') FROM pg_policies WHERE tablename = 'inbox_live_signals'`)).toBe(
        'inbox_live_signals_select:SELECT:authenticated'
      )
    })

    it('R1/R3 the claim, assign, discard and list functions are service-role only', async () => {
      const { conversationId: c } = await inbound(A)
      for (const role of ['anon', 'authenticated'] as const) {
        for (const q of [
          `SELECT * FROM inbox_claim_conversation('${A}', '${c}', '${X}', NULL, TRUE)`,
          `SELECT * FROM inbox_assign_conversation('${A}', '${c}', '${X}')`,
          `SELECT discard_inbox_staff_send('${A}', '${c}')`,
          `SELECT count(*) FROM list_inbox_conversations('${A}', 'open', NULL, NULL, 50, NULL)`,
        ]) {
          await expect(slotSqlAs(role, q, X), `${role}: ${q}`).rejects.toThrow(/permission denied/)
        }
      }
      expect(await assigneeOf(c)).toBe('null')
    })
  })
})
