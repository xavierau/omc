// INBOX-002 W1 route tests (threat R1, R2, R3, R4 in-process, R5; spec AC-1..AC-5;
// W1 r2 code review PR #281: F2 take-over, F4 claim only with a send, F6 resolved race)
// over the in-memory inbox, whose assignment mirrors migration 115. The SQL
// itself (race, scoping, target check, live signals, RLS) is proven on the
// slot Postgres in inbox-assignment.slot.db.test.ts. The provider is a
// recording fake (slice-1 R16).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/inbox/staff-inbox-deps', () => ({ staffInboxDeps: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/inbox-switch-repository', () => ({ readInboxSwitch: vi.fn() }))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { readInboxSwitch } from '@/infrastructure/supabase/repositories/inbox-switch-repository'
import { fakeStaffInbox, type FakeConversation, type FakeStaffInbox } from '@/test-utils/fake-staff-inbox'
import { GET as listRoute } from '../route'
import { GET as assigneesRoute } from '../assignees/route'
import { GET as threadRoute } from '../[conversationId]/route'
import { POST as assignRoute } from '../[conversationId]/assign/route'
import { POST as sendTextRoute } from '../[conversationId]/messages/route'
import { POST as sendTemplateRoute } from '../[conversationId]/template/route'
import { POST as retryRoute } from '../[conversationId]/messages/[messageId]/retry/route'
import { POST as resolveRoute } from '../[conversationId]/resolve/route'
import { POST as reopenRoute } from '../[conversationId]/reopen/route'

const A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const X = 'cccccccc-0000-4000-8000-00000000000c'
const Y = 'dddddddd-0000-4000-8000-00000000000d'
const Z = 'eeeeeeee-0000-4000-8000-00000000000e'
const B_USER = 'ffffffff-0000-4000-8000-00000000000f'

let world: FakeStaffInbox
let conv: FakeConversation

function as(userId: string, restaurantId = A, role = 'staff') {
  vi.mocked(getTenantContext).mockResolvedValue({ userId, restaurantId, role, tenantStatus: 'active' })
}
const url = (path: string) => `http://localhost/api/dashboard/inbox${path}`
const post = (path: string, body: unknown) =>
  new NextRequest(url(path), { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })

const assign = (cid: string, userId: unknown, extra: Record<string, unknown> = {}) => assignRoute(post(`/${cid}/assign`, { userId, ...extra }), p({ conversationId: cid }))
const sendText = (cid: string, text = 'hi') => sendTextRoute(post(`/${cid}/messages`, { text }), p({ conversationId: cid }))
const thread = async (cid: string) => (await threadRoute(new NextRequest(url(`/${cid}`)), p({ conversationId: cid }))).json()

function template() {
  const t = { id: randomUUID(), restaurantId: A, name: 'order_ready', language: 'zh_HK', category: 'UTILITY' as const, status: 'approved', bodyText: '你好 {{name}}', needsExtraParams: false }
  world.templates.push(t)
  return t
}
function failedMessage(c: FakeConversation, author = X) {
  return world.addMessage(c, { kind: 'out', automated: false, status: 'failed', statusError: '131000 x', body: world.keyring.seal('再試'), authorUserId: author })
}

/** Each staff send path (spec AC-3: text, template, quick reply = text, retry) for conversation `c`. */
function sendPaths(c: FakeConversation) {
  return {
    text: () => sendText(c.id),
    template: () => sendTemplateRoute(post(`/${c.id}/template`, { templateId: template().id, variables: { name: 'Ann' } }), p({ conversationId: c.id })),
    retry: () => {
      const m = failedMessage(c)
      return retryRoute(post(`/${c.id}/messages/${m.id}/retry`, {}), p({ conversationId: c.id, messageId: m.id }))
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  world = fakeStaffInbox()
  vi.mocked(staffInboxDeps).mockImplementation(() => world.deps)
  vi.mocked(readInboxSwitch).mockImplementation(async (rid) => rid === A || rid === B)
  world.tenants.push({ userId: X, restaurantId: A, role: 'staff' }, { userId: Y, restaurantId: A, role: 'admin' }, { userId: Z, restaurantId: A, role: 'staff' })
  world.tenants.push({ userId: B_USER, restaurantId: B, role: 'admin' })
  conv = world.addConversation(A, { contactName: '陳大文' })
  world.addMessage(conv, { body: world.keyring.seal('我想訂位') })
})

describe('R1 assignment is scoped to the restaurant, behind the slice-1 guard and switch', () => {
  it("R1 a restaurant-B user assigning A's conversation (me, a user, null) → 404 and the row unchanged", async () => {
    conv.assignedUserId = X
    as(B_USER, B)
    for (const userId of ['me', B_USER, X, null]) {
      const res = await assign(conv.id, userId)
      expect({ userId, status: res.status, body: await res.json() }).toEqual({ userId, status: 404, body: { error: 'not_found' } })
    }
    expect(conv.assignedUserId).toBe(X)
    expect(world.writes).toEqual([])
    expect(world.audit).toEqual([])
  })

  it('R1 an unknown conversation id or a non-UUID → 404', async () => {
    as(X)
    expect((await assign(randomUUID(), 'me')).status).toBe(404)
    expect((await assignRoute(post('/nope/assign', { userId: 'me' }), p({ conversationId: 'nope' }))).status).toBe(404)
  })

  it('R1 inbox switched off → 404 not_found on assign and assignees, exactly as the slice-1 routes', async () => {
    vi.mocked(readInboxSwitch).mockResolvedValue(false)
    as(X)
    const a = await assign(conv.id, 'me')
    const b = await assigneesRoute()
    expect([a.status, await a.json(), b.status, await b.json()]).toEqual([404, { error: 'not_found' }, 404, { error: 'not_found' }])
    expect(conv.assignedUserId).toBeNull()
  })

  it('R1 no session → 401, no tenant role → 403, a viewer role → 403; nothing written', async () => {
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
    expect((await assign(conv.id, 'me')).status).toBe(401)
    expect((await assigneesRoute()).status).toBe(401)
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Forbidden: no access to tenant', 403))
    expect((await assign(conv.id, 'me')).status).toBe(403)
    as(X, A, 'viewer')
    expect((await assign(conv.id, 'me')).status).toBe(403)
    expect((await assigneesRoute()).status).toBe(403)
    expect(world.writes).toEqual([])
  })

  it('R1 a non-JSON body → 415; a body that is not the schema → 422 invalid_body', async () => {
    as(X)
    const form = new NextRequest(url(`/${conv.id}/assign`), { method: 'POST', body: 'userId=me', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    expect((await assignRoute(form, p({ conversationId: conv.id }))).status).toBe(415)
    expect(await (await assignRoute(post(`/${conv.id}/assign`, { userId: 42 }), p({ conversationId: conv.id }))).json()).toEqual({ error: 'invalid_body' })
    expect(world.writes).toEqual([])
  })
})

describe('R2 the target must be an admin|staff user of the same restaurant; the picker leaks nothing', () => {
  it('R2 target in another restaurant → 422 invalid_assignee, no change, no audit', async () => {
    as(X)
    const res = await assign(conv.id, B_USER)
    expect([res.status, await res.json()]).toEqual([422, { error: 'invalid_assignee' }])
    expect(conv.assignedUserId).toBeNull()
    expect(world.audit).toEqual([])
  })

  it('R2 unknown target, or a string that is not a UUID → 422, no change', async () => {
    as(X)
    conv.assignedUserId = Y
    for (const target of [randomUUID(), 'not-a-user']) {
      const res = await assign(conv.id, target)
      expect([res.status, await res.json()]).toEqual([422, { error: 'invalid_assignee' }])
    }
    expect(conv.assignedUserId).toBe(Y)
    expect(world.writes).toEqual([])
  })

  it("R2 assignees for A: A's admin and staff only, { userId, displayName } and no email key", async () => {
    world.tenants.push({ userId: randomUUID(), restaurantId: A, role: 'viewer' })
    as(X)
    const res = await assigneesRoute()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(body.map((a: { userId: string }) => a.userId).sort()).toEqual([X, Y, Z].sort())
    expect(body.every((a: object) => Object.keys(a).sort().join() === 'displayName,userId')).toBe(true)
    expect(JSON.stringify(body)).not.toContain(B_USER)
    expect(JSON.stringify(body)).not.toMatch(/email|@/)
  })
})

describe('AC-1 / AC-2 assign to me, reassign, unassign; the assignee shows in the thread and the list', () => {
  it('AC-1 Assign to me on an unassigned conversation → 200, the thread and list row name the assignee', async () => {
    as(X)
    const res = await assign(conv.id, 'me')
    expect([res.status, await res.json()]).toEqual([200, { assigneeUserId: X, assigneeName: 'staff-cccc' }])
    expect((await thread(conv.id)).conversation).toMatchObject({ assigneeUserId: X, assigneeName: 'staff-cccc' })
    const list = await (await listRoute(new NextRequest(url('?view=open')))).json()
    expect(list.conversations[0]).toMatchObject({ id: conv.id, assigneeUserId: X, assigneeName: 'staff-cccc' })
  })

  it('AC-1 an unassigned conversation reads assignee null in thread and list', async () => {
    as(X)
    expect((await thread(conv.id)).conversation).toMatchObject({ assigneeUserId: null, assigneeName: null })
    const list = await (await listRoute(new NextRequest(url('?view=open')))).json()
    expect(list.conversations[0]).toMatchObject({ assigneeUserId: null, assigneeName: null })
  })

  it("AC-4 Assign to me on another user's conversation → 409 assigned_to_other naming the holder; taking over = reassign to self", async () => {
    conv.assignedUserId = X
    as(Y)
    const res = await assign(conv.id, 'me')
    expect([res.status, await res.json()]).toEqual([409, { error: 'assigned_to_other', assigneeUserId: X, assigneeName: 'staff-cccc' }])
    expect(conv.assignedUserId).toBe(X)
    const takeOver = await assign(conv.id, Y)
    expect(takeOver.status).toBe(200)
    expect(conv.assignedUserId).toBe(Y)
  })

  it('AC-2 any inbox user reassigns to a colleague, then unassigns', async () => {
    conv.assignedUserId = X
    as(Z)
    expect(await (await assign(conv.id, Y)).json()).toEqual({ assigneeUserId: Y, assigneeName: 'staff-dddd' })
    expect(await (await assign(conv.id, null)).json()).toEqual({ assigneeUserId: null, assigneeName: null })
    expect(conv.assignedUserId).toBeNull()
  })

  it('G4 resolve and reopen keep the assignee', async () => {
    conv.assignedUserId = X
    as(Y)
    await resolveRoute(post(`/${conv.id}/resolve`, {}), p({ conversationId: conv.id }))
    expect(conv.assignedUserId).toBe(X)
    await reopenRoute(post(`/${conv.id}/reopen`, {}), p({ conversationId: conv.id }))
    expect(conv.assignedUserId).toBe(X)
  })
})

describe('R5 exactly one ids-only audit row per assignment change', () => {
  const row = (action: string, actor: string, from: string | null, to: string | null) => ({
    action, actorUserId: actor, restaurantId: A, conversationId: conv.id, messageId: null, assignment: { fromUserId: from, toUserId: to },
  })

  it('R5 assign (me), reassign, unassign → inbox.assign, inbox.reassign, inbox.unassign with old and new ids', async () => {
    as(X)
    await assign(conv.id, 'me')
    as(Z)
    await assign(conv.id, Y)
    await assign(conv.id, null)
    expect(world.audit).toEqual([row('inbox.assign', X, null, X), row('inbox.reassign', Z, X, Y), row('inbox.unassign', Z, Y, null)])
  })

  it('R5 assigning an unassigned conversation to a colleague → inbox.assign from null', async () => {
    as(X)
    await assign(conv.id, Y)
    expect(world.audit).toEqual([row('inbox.assign', X, null, Y)])
  })

  it('R5 the implicit claim by a first reply → one inbox.claim row plus the send row; a second reply adds no claim row', async () => {
    as(Y)
    const sent = await (await sendText(conv.id, 'SENTINEL-body')).json()
    expect(world.audit).toEqual([row('inbox.claim', Y, null, Y), { action: 'inbox.send_text', actorUserId: Y, restaurantId: A, conversationId: conv.id, messageId: sent.message.id }])
    await sendText(conv.id, 'again')
    expect(world.audit.filter((a) => a.action === 'inbox.claim')).toHaveLength(1)
  })

  it('R5 no change (already mine, same target, unassign when unassigned) → no audit row; rows carry no name or body', async () => {
    conv.assignedUserId = X
    as(X)
    await assign(conv.id, 'me')
    await assign(conv.id, X)
    conv.assignedUserId = null
    await assign(conv.id, null)
    expect(world.audit).toEqual([])
    await assign(conv.id, 'me')
    const json = JSON.stringify(world.audit)
    expect(json).not.toMatch(/staff-|陳大文|我想訂位|\+999/)
  })
})

describe('R3 only the assignee sends: every send path claims before the provider', () => {
  for (const path of ['text', 'template', 'retry'] as const) {
    it(`R3 ${path}: assigned to X, Y sends → 409 assigned_to_other naming X; no provider call, no outbound row left, no handover`, async () => {
      conv.assignedUserId = X
      const send = sendPaths(conv)[path]
      as(Y)
      const before = world.messages.length
      const res = await send()
      expect([res.status, await res.json()]).toEqual([409, { error: 'assigned_to_other', assigneeUserId: X, assigneeName: 'staff-cccc' }])
      expect(world.calls).toEqual([])
      expect(world.messages.length - before).toBe(path === 'retry' ? 1 : 0) // retry: only the seeded failed message
      // F4: the claim runs after the pending row / retry claim; a refused claim takes it back, nothing else is written.
      const undo = path === 'retry' ? [expect.stringMatching(/^retry:.+:failed$/)] : [`staff_send:${conv.id}`, expect.stringMatching(/^discard:/)]
      expect(world.writes).toEqual(undo)
      expect(world.messages.every((m) => m.retryClaimedAt === null && m.status !== 'pending')).toBe(true)
      expect(conv.handoffAt).toBeNull()
      expect(conv.assignedUserId).toBe(X)
    })

    it(`R3 ${path}: unassigned, Y sends → 200 and Y is the assignee (spec G3)`, async () => {
      const send = sendPaths(conv)[path]
      as(Y)
      expect((await send()).status).toBe(200)
      expect(world.calls).toHaveLength(1)
      expect(conv.assignedUserId).toBe(Y)
    })

    it(`R3 ${path}: the assignee sends → 200`, async () => {
      conv.assignedUserId = X
      const send = sendPaths(conv)[path]
      as(X)
      expect((await send()).status).toBe(200)
      expect(world.calls).toHaveLength(1)
    })
  }

  it('R3 reassigned between loading the thread and sending → 409, nothing sent', async () => {
    as(Y)
    expect((await thread(conv.id)).conversation.assigneeUserId).toBeNull()
    as(Z)
    await assign(conv.id, X)
    as(Y)
    const res = await sendText(conv.id)
    expect(res.status).toBe(409)
    expect((await res.json()).assigneeUserId).toBe(X)
    expect(world.calls).toEqual([])
  })

  it('R3 a refused send (window closed, empty text) does not claim the conversation', async () => {
    as(Y)
    expect((await sendText(conv.id, '  ')).status).toBe(422)
    world.windowsOpen.clear()
    expect((await sendText(conv.id)).status).toBe(422)
    expect(conv.assignedUserId).toBeNull()
  })

  it('R3 a resolved conversation still answers 409 conversation_resolved before any claim', async () => {
    conv.resolvedAt = new Date().toISOString()
    as(Y)
    expect(await (await sendText(conv.id)).json()).toEqual({ error: 'conversation_resolved' })
    expect(conv.assignedUserId).toBeNull()
  })
})

describe('F2 Assign to me takes over by compare-and-set on the assignee the user saw (spec AC-1, AC-4)', () => {
  const row = (action: string, actor: string, from: string | null, to: string | null) => ({
    action, actorUserId: actor, restaurantId: A, conversationId: conv.id, messageId: null, assignment: { fromUserId: from, toUserId: to },
  })

  it('F2 Y with expected = X on X\'s conversation → 200, Y is the assignee, one inbox.reassign row X → Y', async () => {
    conv.assignedUserId = X
    as(Y)
    const res = await assign(conv.id, 'me', { expectedAssigneeUserId: X })
    expect([res.status, await res.json()]).toEqual([200, { assigneeUserId: Y, assigneeName: 'staff-dddd' }])
    expect(conv.assignedUserId).toBe(Y)
    expect(world.audit).toEqual([row('inbox.reassign', Y, X, Y)])
  })

  it('F2 Y with expected = X after X was reassigned to Z → 409 naming Z, no change, no audit', async () => {
    conv.assignedUserId = X
    as(Z)
    await assign(conv.id, Z)
    world.audit.length = 0
    as(Y)
    const res = await assign(conv.id, 'me', { expectedAssigneeUserId: X })
    expect([res.status, await res.json()]).toEqual([409, { error: 'assigned_to_other', assigneeUserId: Z, assigneeName: 'staff-eeee' }])
    expect(conv.assignedUserId).toBe(Z)
    expect(world.audit).toEqual([])
  })

  it('F2 two parallel take-overs with the same expected holder → exactly one 200, the other 409 naming the winner; one audit row', async () => {
    conv.assignedUserId = X
    as(Y)
    const first = assign(conv.id, 'me', { expectedAssigneeUserId: X })
    as(Z)
    const second = assign(conv.id, 'me', { expectedAssigneeUserId: X })
    const results = await Promise.all([first, second])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await results.find((r) => r.status === 409)!.json()).assigneeUserId).toBe(conv.assignedUserId)
    expect(world.audit).toEqual([row('inbox.reassign', conv.assignedUserId!, X, conv.assignedUserId)])
  })

  it("F2 'me' with expected null (or missing) on an unassigned conversation keeps the claim: 200, inbox.assign from null", async () => {
    as(Y)
    expect((await assign(conv.id, 'me', { expectedAssigneeUserId: null })).status).toBe(200)
    expect(world.audit).toEqual([row('inbox.assign', Y, null, Y)])
    expect(conv.assignedUserId).toBe(Y)
    as(Z)
    expect((await assign(conv.id, 'me')).status).toBe(409)
    expect((await assign(conv.id, 'me', { expectedAssigneeUserId: null })).status).toBe(409)
    expect(conv.assignedUserId).toBe(Y)
  })

  it('F2 expected = the caller or any id on an unassigned conversation → 200 (unassigned is always claimable); a non-UUID expected → 422 invalid_body', async () => {
    as(Y)
    expect((await assign(conv.id, 'me', { expectedAssigneeUserId: X })).status).toBe(200)
    expect((await assign(conv.id, 'me', { expectedAssigneeUserId: Z })).status).toBe(200) // already mine
    expect(world.audit).toEqual([row('inbox.assign', Y, null, Y)])
    const bad = await assign(conv.id, 'me', { expectedAssigneeUserId: 'not-a-uuid' })
    expect([bad.status, await bad.json()]).toEqual([422, { error: 'invalid_body' }])
  })

  it('F2 a send never takes over: X holds it, Y sends → 409 (sends keep claim-or-verify)', async () => {
    conv.assignedUserId = X
    as(Y)
    expect((await sendText(conv.id)).status).toBe(409)
    expect(conv.assignedUserId).toBe(X)
  })
})

describe('F4 a refused or failed send never claims the conversation', () => {
  it('F4 retry_in_progress on an unassigned conversation → 409, assignee stays null, no inbox.claim row', async () => {
    const m = world.addMessage(conv, { kind: 'out', status: 'failed', statusError: '131000 x', body: world.keyring.seal('再試'), authorUserId: X, retryClaimedAt: new Date().toISOString() })
    as(Y)
    const res = await retryRoute(post(`/${conv.id}/messages/${m.id}/retry`, {}), p({ conversationId: conv.id, messageId: m.id }))
    expect([res.status, await res.json()]).toEqual([409, { error: 'retry_in_progress' }])
    expect(conv.assignedUserId).toBeNull()
    expect(world.audit.filter((a) => a.action === 'inbox.claim')).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('F4 the pending row is not written (store answers null) → 404, assignee null, no claim row, nothing sent', async () => {
    world.deps.store = { ...world.deps.store, recordStaffSend: async () => null }
    as(Y)
    expect((await sendText(conv.id)).status).toBe(404)
    expect(conv.assignedUserId).toBeNull()
    expect(world.audit).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('F4 the pending write throws → 500, assignee null, no claim row, nothing sent (text and template)', async () => {
    world.deps.store = { ...world.deps.store, recordStaffSend: async () => Promise.reject(new Error('inbox.record_staff_send failed: 08006')) }
    as(Y)
    const paths = sendPaths(conv)
    for (const send of [paths.text, paths.template]) expect((await send()).status).toBe(500)
    expect(conv.assignedUserId).toBeNull()
    expect(world.audit).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('F4 the claim itself fails (DB error) → 500, the pending row / retry claim is taken back, nothing sent (text, template, retry)', async () => {
    world.deps.assignment = { ...world.deps.assignment, claim: async () => Promise.reject(new Error('inbox.claim failed: 08006')) }
    as(Y)
    const paths = sendPaths(conv)
    const before = world.messages.length
    for (const send of [paths.text, paths.template, paths.retry]) expect((await send()).status).toBe(500)
    expect(world.calls).toEqual([])
    expect(world.messages.length - before).toBe(1) // only the retry's seeded failed message
    expect(world.messages.every((m) => m.status !== 'pending' && m.retryClaimedAt === null)).toBe(true)
    expect(world.audit).toEqual([])
  })

  it('F4 a refused claim whose undo fails still answers 409 and logs the ids (no body, no name)', async () => {
    conv.assignedUserId = X
    world.deps.store = { ...world.deps.store, discardStaffSend: async () => Promise.reject(new Error('inbox.discard_staff_send failed: 08006')) }
    as(Y)
    const res = await sendText(conv.id, 'SENTINEL-body')
    expect(res.status).toBe(409)
    expect(world.calls).toEqual([])
    const log = world.logs.find((l) => l.event === 'inbox.refused_send_undo_failed')
    expect(log).toMatchObject({ level: 'error', data: { restaurantId: A, conversationId: conv.id, error: 'inbox.discard_staff_send failed: 08006' } })
    expect(JSON.stringify(world.logs)).not.toMatch(/SENTINEL|staff-|陳大文/)
  })
})

describe('F6 resolved between the writable check and the claim', () => {
  for (const path of ['text', 'template', 'retry'] as const) {
    it(`F6 ${path}: resolved after the check → 409 conversation_resolved, the provider got nothing, no outbound row left, no claim`, async () => {
      const send = sendPaths(conv)[path]
      const original = world.deps.store.findConversation
      world.deps.store = {
        ...world.deps.store,
        findConversation: async (rid, cid) => {
          const ref = await original(rid, cid)
          const seen = ref && { ...ref }
          conv.resolvedAt = new Date().toISOString()
          return seen
        },
      }
      as(Y)
      const before = world.messages.length
      const res = await send()
      expect([res.status, await res.json()]).toEqual([409, { error: 'conversation_resolved' }])
      expect(world.calls).toEqual([])
      expect(world.messages.length - before).toBe(path === 'retry' ? 1 : 0)
      expect(world.messages.every((m) => m.status !== 'pending' && m.retryClaimedAt === null)).toBe(true)
      expect(conv.assignedUserId).toBeNull()
      expect(world.audit).toEqual([])
    })
  }
})

describe('R4 (in-process) two claims at once → one winner', () => {
  it('R4 two parallel first sends by Y and Z → exactly one provider call; the other 409 naming the winner', async () => {
    let release!: () => void
    world.gate = new Promise((r) => (release = r))
    as(Y)
    const first = sendText(conv.id, 'from Y')
    as(Z)
    const second = sendText(conv.id, 'from Z')
    await new Promise((r) => setTimeout(r, 10))
    release()
    const results = await Promise.all([first, second])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    expect(world.calls).toHaveLength(1)
    expect(world.audit.filter((a) => a.action === 'inbox.claim')).toHaveLength(1)
    const loser = await results.find((r) => r.status === 409)!.json()
    expect(loser.assigneeUserId).toBe(conv.assignedUserId)
  })

  it('R4 two parallel Assign to me → one 200, one 409, one audit row', async () => {
    as(Y)
    const first = assign(conv.id, 'me')
    as(Z)
    const second = assign(conv.id, 'me')
    const statuses = (await Promise.all([first, second])).map((r) => r.status).sort()
    expect(statuses).toEqual([200, 409])
    expect(world.audit).toHaveLength(1)
  })
})

describe('AC-5 views Mine and Unassigned', () => {
  it("AC-5 mine = the viewer's open conversations; unassigned = open conversations nobody holds", async () => {
    const mine = world.addConversation(A)
    const others = world.addConversation(A)
    const resolvedMine = world.addConversation(A, { resolvedAt: new Date().toISOString() })
    mine.assignedUserId = X
    others.assignedUserId = Y
    resolvedMine.assignedUserId = X
    as(X)
    const ids = async (view: string) => ((await (await listRoute(new NextRequest(url(`?view=${view}`)))).json()).conversations as Array<{ id: string }>).map((c) => c.id)
    expect(await ids('mine')).toEqual([mine.id])
    expect(await ids('unassigned')).toEqual([conv.id])
    as(Y)
    expect(await ids('mine')).toEqual([others.id])
    as(B_USER, B)
    expect(await ids('mine')).toEqual([])
    expect(await ids('unassigned')).toEqual([])
  })
})

describe('W2 viewer field: isMine is computed on the server from the tenant context (threat R3)', () => {
  const listed = async () => ((await (await listRoute(new NextRequest(url('?view=open')))).json()).conversations as Array<{ id: string; isMine: boolean }>)
  it('W2 isMine is true only for the assignee, in the thread and in the list row; unassigned reads false for everyone', async () => {
    as(X)
    expect((await thread(conv.id)).conversation.isMine).toBe(false)
    expect((await listed())[0]).toMatchObject({ id: conv.id, isMine: false })
    await assign(conv.id, 'me')
    expect((await thread(conv.id)).conversation).toMatchObject({ assigneeUserId: X, isMine: true })
    expect((await listed())[0]).toMatchObject({ id: conv.id, isMine: true })
    as(Y)
    expect((await thread(conv.id)).conversation).toMatchObject({ assigneeUserId: X, isMine: false })
    expect((await listed())[0]).toMatchObject({ id: conv.id, isMine: false })
  })

  it('W2 a client cannot make isMine true: the request carries no viewer input the route reads', async () => {
    conv.assignedUserId = X
    as(Y)
    const res = await threadRoute(new NextRequest(url(`/${conv.id}?viewer=${X}&isMine=true`), { headers: { 'x-user-id': X } }), p({ conversationId: conv.id }))
    expect((await res.json()).conversation.isMine).toBe(false)
  })
})
