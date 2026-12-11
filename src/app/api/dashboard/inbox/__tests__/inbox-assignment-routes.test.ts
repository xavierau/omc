// INBOX-002 W1 route tests (threat R1, R2, R3, R4 in-process, R5; spec AC-1..AC-5)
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

const assign = (cid: string, userId: unknown) => assignRoute(post(`/${cid}/assign`, { userId }), p({ conversationId: cid }))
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
    it(`R3 ${path}: assigned to X, Y sends → 409 assigned_to_other naming X; no provider call, no outbound row, no handover`, async () => {
      conv.assignedUserId = X
      const send = sendPaths(conv)[path]
      as(Y)
      const before = world.messages.length
      const res = await send()
      expect([res.status, await res.json()]).toEqual([409, { error: 'assigned_to_other', assigneeUserId: X, assigneeName: 'staff-cccc' }])
      expect(world.calls).toEqual([])
      expect(world.messages.length - before).toBe(path === 'retry' ? 1 : 0) // retry: only the seeded failed message
      expect(world.writes.filter((w) => !w.startsWith('claim:'))).toEqual([])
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
