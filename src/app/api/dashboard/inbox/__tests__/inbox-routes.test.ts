// INBOX-001 W2 route tests (threat R1, R7, R11, R14, R15) over an in-memory
// inbox that filters every read and write by restaurant, as the SQL does. The
// real SQL scoping, R10 and R13 are proven on the local stack in
// inbox-staff.postgrest.db.test.ts. The provider is a recording fake (R16).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/inbox/staff-inbox-deps', () => ({ staffInboxDeps: vi.fn() }))
// W2d (spec O7): the restaurant's inbox switch; ON for every test below unless one says otherwise.
vi.mock('@/infrastructure/supabase/repositories/inbox-switch-repository', () => ({ readInboxSwitch: vi.fn() }))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { staffInboxDeps } from '@/application/inbox/staff-inbox-deps'
import { readInboxSwitch } from '@/infrastructure/supabase/repositories/inbox-switch-repository'
import { rateLimit } from '@/infrastructure/rate-limit/rate-limiter'
import { fakeStaffInbox, type FakeConversation, type FakeStaffInbox } from '@/test-utils/fake-staff-inbox'
import type { InboxTemplate } from '@/domain/inbox/staff-send-rules'
import { GET as listRoute } from '../route'
import { GET as unreadRoute } from '../unread/route'
import { GET as templatesRoute } from '../templates/route'
import { GET as threadRoute } from '../[conversationId]/route'
import { POST as sendTextRoute } from '../[conversationId]/messages/route'
import { POST as sendTemplateRoute } from '../[conversationId]/template/route'
import { POST as retryRoute } from '../[conversationId]/messages/[messageId]/retry/route'
import { POST as readRoute } from '../[conversationId]/read/route'
import { POST as resolveRoute } from '../[conversationId]/resolve/route'
import { POST as reopenRoute } from '../[conversationId]/reopen/route'

const A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const USER = 'cccccccc-0000-4000-8000-00000000000c'

let world: FakeStaffInbox
let convA: FakeConversation

function as(role: string, restaurantId = A, userId = USER) {
  vi.mocked(getTenantContext).mockResolvedValue({ userId, restaurantId, role, tenantStatus: 'active' })
}
const anonymous = () => vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
const noTenantRole = () => vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Forbidden: no access to tenant', 403))

const url = (path: string) => `http://localhost/api/dashboard/inbox${path}`
const get = (path: string) => new NextRequest(url(path))
function post(path: string, body: unknown, contentType = 'application/json') {
  return new NextRequest(url(path), { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': contentType } })
}
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })

function template(patch: Partial<InboxTemplate & { restaurantId: string }> = {}) {
  const t = { id: randomUUID(), restaurantId: A, name: 'order_update', language: 'zh_HK', category: 'UTILITY' as const, status: 'approved', bodyText: '你好 {{name}}，你的訂單 {{code}} 已準備好。', needsExtraParams: false, ...patch }
  world.templates.push(t)
  return t
}

function failedStaffMessage(conv: FakeConversation, text = '今晚7點有位嗎?') {
  return world.addMessage(conv, { kind: 'out', automated: false, status: 'failed', statusError: '131000 Something went wrong', body: world.keyring.seal(text), authorUserId: USER })
}

/** Every state-changing route, called for conversation `cid` (and a message id where it needs one). */
function postRoutes(cid: string, mid: string = randomUUID()) {
  return {
    send_text: (contentType?: string) => sendTextRoute(post(`/${cid}/messages`, { text: 'hi' }, contentType), p({ conversationId: cid })),
    send_template: (contentType?: string) => sendTemplateRoute(post(`/${cid}/template`, { templateId: world.templates[0]?.id ?? randomUUID(), variables: {} }, contentType), p({ conversationId: cid })),
    retry: (contentType?: string) => retryRoute(post(`/${cid}/messages/${mid}/retry`, {}, contentType), p({ conversationId: cid, messageId: mid })),
    read: (contentType?: string) => readRoute(post(`/${cid}/read`, { upToMessageId: mid }, contentType), p({ conversationId: cid })),
    resolve: (contentType?: string) => resolveRoute(post(`/${cid}/resolve`, {}, contentType), p({ conversationId: cid })),
    reopen: (contentType?: string) => reopenRoute(post(`/${cid}/reopen`, {}, contentType), p({ conversationId: cid })),
  }
}

function getRoutes(cid: string) {
  return {
    list: () => listRoute(get('?view=open')),
    unread: () => unreadRoute(),
    templates: () => templatesRoute(),
    thread: () => threadRoute(get(`/${cid}`), p({ conversationId: cid })),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  world = fakeStaffInbox()
  vi.mocked(staffInboxDeps).mockImplementation(() => world.deps)
  vi.mocked(readInboxSwitch).mockImplementation(async (restaurantId) => restaurantId === A || restaurantId === B)
  convA = world.addConversation(A, { unreadCount: 3, contactName: '陳大文' })
  world.addMessage(convA, { body: world.keyring.seal('我想訂位') })
})

describe('W2d AC-OFF the inbox switched off → 404 on every route', () => {
  it('AC-OFF an admin or staff user of a switched-off restaurant → 404 on every route, nothing read or written', async () => {
    vi.mocked(readInboxSwitch).mockImplementation(async (restaurantId) => restaurantId !== A)
    template()
    const failed = failedStaffMessage(convA)
    for (const role of ['admin', 'staff']) {
      as(role)
      for (const [name, call] of Object.entries({ ...getRoutes(convA.id), ...postRoutes(convA.id, failed.id) })) {
        const res = await call()
        expect({ name, status: res.status, body: await res.json() }).toEqual({ name, status: 404, body: { error: 'not_found' } })
        expect(res.headers.get('cache-control')).toBe('no-store')
      }
    }
    expect(vi.mocked(readInboxSwitch)).toHaveBeenCalledWith(A)
    expect(world.writes).toEqual([])
    expect(world.calls).toEqual([])
    expect(world.audit).toEqual([])
  })

  it('AC-READFAIL the switch read fails → 404 (treated off) and one ids-only error line', async () => {
    vi.mocked(readInboxSwitch).mockRejectedValue(new Error('inbox.switch_read failed: 57014'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    as('staff')
    const res = await getRoutes(convA.id).unread()
    expect(res.status).toBe(404)
    expect(error.mock.calls.map((c) => JSON.parse(String(c[0])))).toEqual([
      expect.objectContaining({ level: 'error', event: 'inbox.switch_read_failed', restaurantId: A, error: 'inbox.switch_read failed: 57014' }),
    ])
    expect(world.calls).toEqual([])
    error.mockRestore()
  })

  it('AC-ON the same user with the switch on → 200 as before', async () => {
    as('staff')
    expect((await getRoutes(convA.id).unread()).status).toBe(200)
    expect((await getRoutes(convA.id).list()).status).toBe(200)
  })
})

describe('AC-R1 access: tenant guard, roles, restaurant scoping, 415, no-store', () => {
  it('AC-R1 anonymous → 401 on every route, nothing read or written', async () => {
    anonymous()
    for (const call of [...Object.values(getRoutes(convA.id)), ...Object.values(postRoutes(convA.id))]) {
      const res = await call()
      expect(res.status).toBe(401)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
    expect(world.writes).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('AC-R1 platform admin without a tenant role → 403 (getTenantContext refuses); an unknown role → 403', async () => {
    noTenantRole()
    expect((await listRoute(get(''))).status).toBe(403)
    expect((await postRoutes(convA.id).resolve()).status).toBe(403)
    as('viewer')
    expect((await listRoute(get(''))).status).toBe(403)
    expect((await postRoutes(convA.id).send_text()).status).toBe(403)
    expect(world.writes).toEqual([])
  })

  it('AC-R1 admin and staff of the restaurant both use the inbox', async () => {
    for (const role of ['admin', 'staff']) {
      as(role)
      expect((await listRoute(get(''))).status).toBe(200)
    }
  })

  it("AC-R1 a restaurant-B user with restaurant A's conversation id → 404 on every route and no write, send or audit", async () => {
    as('staff', B)
    template()
    const failed = failedStaffMessage(convA)
    const before = JSON.stringify(world.conversations)
    expect((await getRoutes(convA.id).thread()).status).toBe(404)
    for (const [name, call] of Object.entries(postRoutes(convA.id, failed.id))) {
      const res = await call()
      expect({ name, status: res.status }).toEqual({ name, status: 404 })
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
    expect(world.writes).toEqual([])
    expect(world.calls).toEqual([])
    expect(world.audit).toEqual([])
    expect(JSON.stringify(world.conversations)).toBe(before)
  })

  it('AC-R1 a non-UUID id answers 404 like an unknown one', async () => {
    as('staff')
    expect((await threadRoute(get('/not-a-uuid'), p({ conversationId: 'not-a-uuid' }))).status).toBe(404)
    expect((await threadRoute(get(`/${randomUUID()}`), p({ conversationId: randomUUID() }))).status).toBe(404)
  })

  it('AC-R1 list and unread count for B exclude A', async () => {
    const convB = world.addConversation(B, { unreadCount: 2 })
    as('staff', B)
    const list = await (await listRoute(get('?view=open'))).json()
    expect(list.conversations.map((c: { id: string }) => c.id)).toEqual([convB.id])
    expect(await (await unreadRoute()).json()).toEqual({ total: 2 })
    as('staff', A)
    expect(await (await unreadRoute()).json()).toEqual({ total: 3 })
  })

  it('AC-R1 non-JSON POST → 415 on every state-changing route, nothing written', async () => {
    as('staff')
    template()
    for (const [name, call] of Object.entries(postRoutes(convA.id, failedStaffMessage(convA).id))) {
      for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
        const res = await call(type)
        expect({ name, type, status: res.status }).toEqual({ name, type, status: 415 })
      }
    }
    expect(world.writes).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('AC-R1 responses are no-store; bad view or cursor → 422', async () => {
    as('staff')
    const res = await listRoute(get('?view=open'))
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect((await listRoute(get('?view=everything'))).status).toBe(422)
    expect((await listRoute(get('?before=1;drop'))).status).toBe(422)
  })

  it('AC-R1 (R3) INBOX_ENCRYPTION_KEY missing → 503 inbox_unavailable and no data', async () => {
    world = fakeStaffInbox({ keyring: null })
    vi.mocked(staffInboxDeps).mockImplementation(() => world.deps)
    const conv = world.addConversation(A)
    as('staff')
    for (const call of Object.values(getRoutes(conv.id))) {
      const res = await call()
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'inbox_unavailable' })
    }
    expect((await postRoutes(conv.id).send_text()).status).toBe(503)
    expect(world.calls).toEqual([])
  })
})

describe('AC-R7 staff input validation', () => {
  beforeEach(() => as('staff'))
  const sendText = (text: unknown) => sendTextRoute(post(`/${convA.id}/messages`, { text }), p({ conversationId: convA.id }))
  const sendTemplate = (templateId: string, variables: Record<string, string>) =>
    sendTemplateRoute(post(`/${convA.id}/template`, { templateId, variables }), p({ conversationId: convA.id }))

  it.each([
    ['', 'text_empty'],
    ['   \n ', 'text_empty'],
    ['a'.repeat(4097), 'text_too_long'],
  ])('AC-R7 text %j → 422 %s, no provider call', async (text, code) => {
    const res = await sendText(text)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: code })
    expect(world.calls).toEqual([])
  })

  it('AC-R7 4096 characters (code points, emoji included) is accepted', async () => {
    expect((await sendText('😀'.repeat(4096))).status).toBe(200)
  })

  it('AC-R7 a body that is not the schema → 422 invalid_body', async () => {
    expect((await sendText(42)).status).toBe(422)
    const res = await sendTextRoute(post(`/${convA.id}/messages`, '{not json'), p({ conversationId: convA.id }))
    expect(await res.json()).toEqual({ error: 'invalid_body' })
  })

  it("AC-R7 another restaurant's template id → 404; an unknown or non-UUID id → 404", async () => {
    const foreign = template({ restaurantId: B })
    for (const id of [foreign.id, randomUUID(), 'not-a-uuid']) {
      const res = await sendTemplate(id, { name: 'x', code: 'y' })
      expect(res.status).toBe(404)
    }
    expect(world.calls).toEqual([])
  })

  it.each(['pending', 'rejected', 'paused', 'draft'])('AC-R7 a %s template → 422 template_not_approved', async (status) => {
    const t = template({ status })
    const res = await sendTemplate(t.id, { name: 'x', code: 'y' })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'template_not_approved' })
  })

  it.each([
    [{ name: 'x' }, 'template_variables_count'],
    [{ name: 'x', code: 'y', extra: 'z' }, 'template_variables_count'],
    [{ name: '   ', code: 'y' }, 'template_variable_empty'],
    [{ name: 'a\nb', code: 'y' }, 'template_variable_whitespace'],
    [{ name: 'a\tb', code: 'y' }, 'template_variable_whitespace'],
    [{ name: 'a     b', code: 'y' }, 'template_variable_spaces'],
  ])('AC-R7 variables %j → 422 %s, no provider call', async (variables, code) => {
    const t = template()
    const res = await sendTemplate(t.id, variables)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: code })
    expect(world.calls).toEqual([])
  })

  it('AC-R7 a template with a media header or URL variable is not sendable from the inbox (422 template_unsupported)', async () => {
    const t = template({ needsExtraParams: true })
    expect(await (await sendTemplate(t.id, { name: 'x', code: 'y' })).json()).toEqual({ error: 'template_unsupported' })
  })

  it('AC-R7 ≤4 consecutive spaces and the right names → 200, the provider gets those values', async () => {
    const t = template()
    const res = await sendTemplate(t.id, { name: 'Ann    Lee', code: 'A12' })
    expect(res.status).toBe(200)
    expect(world.calls).toEqual([{ method: 'sendTemplate', phone: convA.phoneE164, templateName: 'order_update', values: { name: 'Ann    Lee', code: 'A12' } }])
  })
})

describe('AC-R11 one audit row per action, ids only', () => {
  // INBOX-002: the sender already holds the conversation, so a send writes only its own row (the claim row is R5's test).
  beforeEach(() => {
    as('staff')
    convA.assignedUserId = USER
  })
  const expectOne = (action: string, messageId: string | null) => {
    expect(world.audit).toEqual([{ action, actorUserId: USER, restaurantId: A, conversationId: convA.id, messageId }])
  }

  it('AC-R11 send text → inbox.send_text with the new message id', async () => {
    const body = await (await sendTextRoute(post(`/${convA.id}/messages`, { text: 'SENTINEL-text' }), p({ conversationId: convA.id }))).json()
    expectOne('inbox.send_text', body.message.id)
    expect(JSON.stringify(world.audit)).not.toContain('SENTINEL')
  })

  it('AC-R11 send template → inbox.send_template', async () => {
    const t = template()
    const body = await (await sendTemplateRoute(post(`/${convA.id}/template`, { templateId: t.id, variables: { name: 'x', code: 'y' } }), p({ conversationId: convA.id }))).json()
    expectOne('inbox.send_template', body.message.id)
  })

  it('AC-R11 a failed send → inbox.send_failed only', async () => {
    world.results.push({ ok: false, kapsoMessageId: null, raw: null, error: { title: 'kapso_send_error', details: '(#131000) Something went wrong' } })
    const res = await sendTextRoute(post(`/${convA.id}/messages`, { text: 'hello' }), p({ conversationId: convA.id }))
    expect(res.status).toBe(502)
    expectOne('inbox.send_failed', (await res.json()).message.id)
  })

  it('AC-R11 retry → inbox.retry', async () => {
    const failed = failedStaffMessage(convA)
    await retryRoute(post(`/${convA.id}/messages/${failed.id}/retry`, {}), p({ conversationId: convA.id, messageId: failed.id }))
    expectOne('inbox.retry', failed.id)
  })

  it('AC-R11 resolve → inbox.resolve; reopen → inbox.reopen', async () => {
    await resolveRoute(post(`/${convA.id}/resolve`, {}), p({ conversationId: convA.id }))
    expectOne('inbox.resolve', null)
    world.audit.length = 0
    await reopenRoute(post(`/${convA.id}/reopen`, {}), p({ conversationId: convA.id }))
    expectOne('inbox.reopen', null)
  })

  it('AC-R11 mark read writes no audit row; an audit failure never fails the action', async () => {
    await readRoute(post(`/${convA.id}/read`, { upToMessageId: world.messages[0].id }), p({ conversationId: convA.id }))
    expect(world.audit).toEqual([])
    world.deps.audit.record = async () => {
      throw new Error('inbox.audit failed: 42501')
    }
    expect((await resolveRoute(post(`/${convA.id}/resolve`, {}), p({ conversationId: convA.id }))).status).toBe(200)
    expect(world.logs.find((l) => l.event === 'inbox.audit_failed')?.data).toMatchObject({ action: 'inbox.resolve' })
  })
})

describe('AC-R14 window, 131047, rate limit, atomic retry', () => {
  beforeEach(() => as('staff'))

  it('AC-R14 text while conversation_windows says closed → 422 window_closed, no provider call, nothing recorded', async () => {
    world.windowsOpen.clear()
    const res = await sendTextRoute(post(`/${convA.id}/messages`, { text: 'hi' }), p({ conversationId: convA.id }))
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'window_closed' })
    expect(world.calls).toEqual([])
    expect(world.writes).toEqual([])
  })

  it('AC-R14 provider 131047 → 422 window_closed, the failed message comes back with its error', async () => {
    world.results.push({ ok: false, kapsoMessageId: null, raw: null, error: { title: 'kapso_send_error', details: '(#131047) Re-engagement message' } })
    const res = await sendTextRoute(post(`/${convA.id}/messages`, { text: 'hi' }), p({ conversationId: convA.id }))
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body).toMatchObject({ error: 'window_closed', providerError: '131047 kapso_send_error', message: { status: 'failed', retryable: true } })
  })

  it('AC-R14 the 31st staff send in a minute → 429 (the real 30/min limiter)', async () => {
    const userId = randomUUID()
    world = fakeStaffInbox({ allowSend: (id) => rateLimit(`inbox-send:${id}`, { maxRequests: 30, windowMs: 60_000 }).success })
    vi.mocked(staffInboxDeps).mockImplementation(() => world.deps)
    const conv = world.addConversation(A)
    as('staff', A, userId)
    const statuses: number[] = []
    for (let i = 0; i < 31; i++) statuses.push((await sendTextRoute(post(`/${conv.id}/messages`, { text: `m${i}` }), p({ conversationId: conv.id }))).status)
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true)
    expect(statuses[30]).toBe(429)
    expect(world.calls).toHaveLength(30)
  })

  it('AC-R14 the composition root wires 30 per minute per user', async () => {
    const { staffInboxDeps: real } = await vi.importActual<typeof import('@/application/inbox/staff-inbox-deps')>('@/application/inbox/staff-inbox-deps')
    const deps = real()
    const userId = randomUUID()
    const allowed = Array.from({ length: 31 }, () => deps.allowSend(userId))
    expect(allowed.filter(Boolean)).toHaveLength(30)
    expect(allowed[30]).toBe(false)
    expect(deps.allowSend(randomUUID())).toBe(true)
  })

  it('AC-R14 two concurrent retries (double click / two tabs) → one provider call; the other 409', async () => {
    const failed = failedStaffMessage(convA)
    let release!: () => void
    world.gate = new Promise((r) => (release = r))
    const retry = () => retryRoute(post(`/${convA.id}/messages/${failed.id}/retry`, {}), p({ conversationId: convA.id, messageId: failed.id }))
    const first = retry()
    const second = retry()
    await new Promise((r) => setTimeout(r, 10))
    release()
    const statuses = (await Promise.all([first, second])).map((r) => r.status).sort()
    expect(statuses).toEqual([200, 409])
    expect(world.calls).toEqual([{ method: 'sendText', phone: convA.phoneE164, text: '今晚7點有位嗎?' }])
    expect(world.messages.find((m) => m.id === failed.id)?.status).toBe('sent')
    expect((await retry()).status).toBe(409)
  })

  it('AC-R14 a retry that fails again keeps the message failed and retryable (once per click)', async () => {
    const failed = failedStaffMessage(convA)
    world.results.push({ ok: false, kapsoMessageId: null, raw: null, error: { title: 'kapso_send_error', details: '(#131026) Undeliverable' } })
    const res = await retryRoute(post(`/${convA.id}/messages/${failed.id}/retry`, {}), p({ conversationId: convA.id, messageId: failed.id }))
    expect(res.status).toBe(502)
    expect((await res.json()).message).toMatchObject({ status: 'failed', statusError: '131026 kapso_send_error', retryable: true })
    expect(world.messages.find((m) => m.id === failed.id)?.retryClaimedAt).toBeNull()
  })

  it('AC-R14 retry of a template or a sent message is refused; resolved conversations are read-only (409)', async () => {
    const tpl = world.addMessage(convA, { kind: 'out', status: 'failed', messageType: 'template', authorUserId: USER })
    expect((await retryRoute(post(`/${convA.id}/messages/${tpl.id}/retry`, {}), p({ conversationId: convA.id, messageId: tpl.id }))).status).toBe(422)
    const sent = world.addMessage(convA, { kind: 'out', status: 'sent', authorUserId: USER })
    expect((await retryRoute(post(`/${convA.id}/messages/${sent.id}/retry`, {}), p({ conversationId: convA.id, messageId: sent.id }))).status).toBe(409)
    convA.resolvedAt = new Date().toISOString()
    const res = await sendTextRoute(post(`/${convA.id}/messages`, { text: 'hi' }), p({ conversationId: convA.id }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'conversation_resolved' })
    expect(world.calls).toEqual([])
  })
})

describe('AC-R15 template consent', () => {
  beforeEach(() => as('staff'))
  const send = (templateId: string) =>
    sendTemplateRoute(post(`/${convA.id}/template`, { templateId, variables: { name: 'x', code: 'y' } }), p({ conversationId: convA.id }))
  const consent = (category: string, status: string, capturedAt = new Date().toISOString()) =>
    world.consents.push({ restaurantId: A, phone: convA.phoneE164, category, status, capturedAt })

  it('AC-R15 any template to an opted_out phone → 422 opted_out', async () => {
    consent('marketing', 'opted_out')
    const res = await send(template().id)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'opted_out' })
    expect(world.calls).toEqual([])
  })

  it('AC-R15 an unsubscribed member is opted out', async () => {
    convA.memberUnsubscribed = true
    expect(await (await send(template().id)).json()).toEqual({ error: 'opted_out' })
  })

  it('AC-R15 MARKETING without an opted_in marketing consent → 422 marketing_consent_required', async () => {
    const t = template({ category: 'MARKETING', name: 'promo' })
    expect(await (await send(t.id)).json()).toEqual({ error: 'marketing_consent_required' })
    consent('marketing', 'pending')
    expect(await (await send(t.id)).json()).toEqual({ error: 'marketing_consent_required' })
  })

  it('AC-R15 MARKETING with opted_in marketing consent → 200', async () => {
    consent('marketing', 'opted_in')
    expect((await send(template({ category: 'MARKETING', name: 'promo' }).id)).status).toBe(200)
  })

  it('AC-R15 UTILITY with no consent row → 200; a later opt-in after an old opt-out → 200', async () => {
    expect((await send(template().id)).status).toBe(200)
    consent('marketing', 'opted_out', '2026-01-01T00:00:00Z')
    consent('marketing', 'opted_in', '2026-06-01T00:00:00Z')
    expect((await send(template().id)).status).toBe(200)
  })
})

describe('AC-6 thread and AC-9 read', () => {
  beforeEach(() => as('staff'))

  it('AC-6 thread: author, decrypted text as a plain string, purged placeholder flag, window from conversation_windows', async () => {
    world.addMessage(convA, { kind: 'out', automated: true, body: world.keyring.seal('Menu'), status: 'read' })
    world.addMessage(convA, { body: null, bodyPurgedAt: new Date().toISOString() })
    const body = await (await threadRoute(get(`/${convA.id}`), p({ conversationId: convA.id }))).json()
    expect(body.conversation).toMatchObject({ id: convA.id, contactName: '陳大文', window: { state: 'open' }, resolved: false })
    expect(body.messages.map((m: { author: string; text: string | null; purged: boolean }) => [m.author, m.text, m.purged])).toEqual(
      expect.arrayContaining([['diner', '我想訂位', false], ['automated', 'Menu', false], ['diner', null, true]])
    )
  })

  it('AC-9 read up to a message of another conversation → 404', async () => {
    const other = world.addConversation(A)
    const foreignMsg = world.addMessage(other)
    const res = await readRoute(post(`/${convA.id}/read`, { upToMessageId: foreignMsg.id }), p({ conversationId: convA.id }))
    expect(res.status).toBe(404)
  })
})
