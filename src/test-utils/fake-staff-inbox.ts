/**
 * INBOX-001 W2: an in-memory staff inbox for route tests. Rows belong to a
 * restaurant and every read/write filters by it, as the SQL does (R1), so a
 * test can prove a foreign id is a 404 that writes nothing. The provider is a
 * recording fake (R16: nothing can reach Kapso), with a scriptable result.
 * INBOX-002: assignment mirrors migration 115 (a send claims only an open
 * conversation that is unassigned or mine; Assign to me also takes over from
 * the expected holder; a target must be an admin|staff tenant row of the same
 * restaurant). discardStaffSend mirrors discard_inbox_staff_send (W1 r2 F4).
 */
import { randomUUID } from 'node:crypto'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import type { DeliveryStatus } from '@/domain/inbox/delivery-status'
import { consentStateFrom, type ConsentRowLike, type InboxTemplate } from '@/domain/inbox/staff-send-rules'
import type { StaffSendRecordInput } from '@/domain/ports/inbox'
import type {
  InboxAuditEntry,
  InboxConversationRef,
  InboxConversationRow,
  InboxMessageRow,
  StaffInboxStore,
} from '@/domain/ports/staff-inbox'
import type { SendResult } from '@/domain/value-objects/send-result'
import type { InboxAssignmentStore } from '@/domain/ports/staff-inbox'
import type { StaffInboxDeps } from '@/application/inbox/staff-inbox-types'

export interface FakeConversation extends InboxConversationRef {
  restaurantId: string
  lastMessageAt: string
}

export interface FakeMessage extends InboxMessageRow {
  restaurantId: string
  conversationId: string
  providerMessageId: string | null
  retryClaimedAt: string | null
}

export interface ProviderCall {
  method: 'sendText' | 'sendTemplate'
  phone: string
  text?: string
  templateName?: string
  values?: Record<string, string>
}

export interface FakeStaffInbox {
  deps: StaffInboxDeps
  keyring: InboxKeyring
  conversations: FakeConversation[]
  messages: FakeMessage[]
  templates: Array<InboxTemplate & { restaurantId: string }>
  consents: Array<ConsentRowLike & { restaurantId: string; phone: string }>
  windowsOpen: Set<string>
  /** INBOX-002: user_tenants rows (who may be assigned in which restaurant). */
  tenants: Array<{ userId: string; restaurantId: string; role: string }>
  audit: InboxAuditEntry[]
  logs: Array<{ level: string; event: string; data: Record<string, unknown> }>
  calls: ProviderCall[]
  writes: string[]
  /** The next provider results (FIFO); default ok. */
  results: SendResult[]
  /** Resolves each provider call only when released (concurrency tests); null = immediate. */
  gate: Promise<void> | null
  /** W2c F5: a store write made after a provider call throws ('throw') or matches nothing ('null'). */
  postSendWrite: 'ok' | 'throw' | 'null'
  addConversation(restaurantId: string, patch?: Partial<FakeConversation>): FakeConversation
  addMessage(conv: FakeConversation, patch?: Partial<FakeMessage>): FakeMessage
}

let fakeWamid = 0
const ok = (): SendResult => ({ ok: true, kapsoMessageId: `wamid.fake-staff-${++fakeWamid}`, raw: {} })

function conversationRow(world: FakeStaffInbox, c: FakeConversation): InboxConversationRow {
  const own = world.messages.filter((m) => m.conversationId === c.id)
  const last = own.sort((a, b) => b.sentAt.localeCompare(a.sentAt))[0] ?? null
  return {
    ...c,
    hasFailed: own.some((m) => m.status === 'failed' && !m.automated),
    lastMessageAt: c.lastMessageAt,
    last: last && { kind: last.kind, automated: last.automated, messageType: last.messageType, status: last.status, templateName: last.templateName, body: last.body, bodyPurgedAt: last.bodyPurgedAt, media: last.media },
  }
}

/** W2c F5 fault injection: true when this write must match nothing; throws for 'throw'. */
function postSendFault(world: FakeStaffInbox): boolean {
  if (world.calls.length === 0 || world.postSendWrite === 'ok') return false
  if (world.postSendWrite === 'throw') throw new Error('inbox.finish_staff_send failed: 08006')
  return true
}

function store(world: FakeStaffInbox): StaffInboxStore {
  const conv = (rid: string, id: string) => world.conversations.find((c) => c.restaurantId === rid && c.id === id) ?? null
  const msg = (rid: string, cid: string, id: string) => world.messages.find((m) => m.restaurantId === rid && m.conversationId === cid && m.id === id) ?? null
  return {
    async list(rid, view, _before, _limit, viewer) {
      const inView = (c: FakeConversation) =>
        view === 'mine' ? c.assignedUserId === viewer && !c.resolvedAt : view === 'unassigned' ? c.assignedUserId === null && !c.resolvedAt : true
      return world.conversations.filter((c) => c.restaurantId === rid && inView(c)).map((c) => conversationRow(world, c))
    },
    async unreadTotal(rid) {
      return world.conversations.filter((c) => c.restaurantId === rid).reduce((sum, c) => sum + c.unreadCount, 0)
    },
    async findConversation(rid, id) {
      return conv(rid, id)
    },
    async messagesPage(rid, cid, _before, limit) {
      return world.messages
        .filter((m) => m.restaurantId === rid && m.conversationId === cid)
        .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
        .slice(0, limit)
    },
    async findMessage(rid, cid, id) {
      return msg(rid, cid, id)
    },
    async markRead(rid, cid, upTo) {
      const c = conv(rid, cid)
      if (!c || !msg(rid, cid, upTo)) return null
      world.writes.push(`read:${cid}`)
      c.unreadCount = 0
      return 0
    },
    async resolve(rid, cid, userId) {
      const c = conv(rid, cid)
      if (!c) return false
      world.writes.push(`resolve:${cid}:${userId}`)
      c.resolvedAt = new Date().toISOString()
      c.handoffAt = null
      return true
    },
    async reopen(rid, cid) {
      const c = conv(rid, cid)
      if (!c) return false
      world.writes.push(`reopen:${cid}`)
      c.resolvedAt = null
      return true
    },
    async recordStaffSend(input: StaffSendRecordInput) {
      const c = conv(input.restaurantId, input.conversationId)
      if (!c || postSendFault(world)) return null
      world.writes.push(`staff_send:${input.conversationId}`)
      const m = world.addMessage(c, {
        kind: 'out',
        automated: false,
        messageType: input.messageType,
        body: input.body,
        sentAt: input.sentAtIso,
        status: input.status,
        statusError: input.statusError,
        authorUserId: input.authorUserId,
        templateName: input.templateName,
        providerMessageId: input.providerMessageId,
      })
      if (input.status === 'sent') c.handoffAt ??= input.sentAtIso
      return m.id
    },
    async finishStaffSend(rid, id, result) {
      const m = world.messages.find((x) => x.restaurantId === rid && x.id === id)
      if (postSendFault(world) || !m || m.kind !== 'out' || m.automated || m.status !== 'pending') return false
      world.writes.push(`finish_send:${id}:${result.status}`)
      m.status = result.status
      m.providerMessageId = result.providerMessageId
      m.statusError = result.status === 'failed' ? result.statusError : null
      const c = world.conversations.find((x) => x.id === m.conversationId) as FakeConversation
      if (result.status === 'sent') c.handoffAt ??= new Date().toISOString()
      return true
    },
    async discardStaffSend(rid, id) {
      const i = world.messages.findIndex((m) => m.restaurantId === rid && m.id === id)
      const m = world.messages[i]
      if (!m || m.kind !== 'out' || m.automated || m.status !== 'pending' || m.providerMessageId !== null) return false
      world.writes.push(`discard:${id}`)
      world.messages.splice(i, 1)
      return true
    },
    async claimRetry(rid, cid, id) {
      const m = msg(rid, cid, id)
      if (!m || m.kind !== 'out' || m.automated || m.status !== 'failed' || m.retryClaimedAt) return null
      m.retryClaimedAt = new Date().toISOString()
      const c = conv(rid, cid) as FakeConversation
      return { messageId: m.id, claimedAt: m.retryClaimedAt, messageType: m.messageType, body: m.body, templateName: m.templateName, phoneE164: c.phoneE164 }
    },
    async finishRetry(rid, id, claimedAt, result) {
      const m = world.messages.find((x) => x.restaurantId === rid && x.id === id)
      if (postSendFault(world) || !m || m.retryClaimedAt !== claimedAt) return false
      world.writes.push(`retry:${id}:${result.status}`)
      m.status = result.status
      m.providerMessageId = result.providerMessageId ?? m.providerMessageId
      m.statusError = result.status === 'failed' ? (result.statusError ?? m.statusError) : null
      m.retryClaimedAt = null
      const c = world.conversations.find((x) => x.id === m.conversationId) as FakeConversation
      if (result.status === 'sent') c.handoffAt ??= new Date().toISOString()
      return true
    },
  }
}

/** Synchronous between awaits, so a claim is atomic exactly as the SQL row lock makes it. */
function assignment(world: FakeStaffInbox): InboxAssignmentStore {
  const conv = (rid: string, id: string) => world.conversations.find((c) => c.restaurantId === rid && c.id === id) ?? null
  return {
    async claim(rid, cid, { actorUserId: actor, expectedUserId, forSend }) {
      const c = conv(rid, cid)
      if (!c) return { kind: 'not_found' }
      if (forSend && c.resolvedAt) return { kind: 'resolved' }
      const prev = c.assignedUserId
      if (prev === actor) return { kind: 'already_mine' }
      if (prev !== null && (forSend || prev !== expectedUserId)) return { kind: 'assigned_to_other', assigneeUserId: prev }
      world.writes.push(`claim:${cid}:${actor}`)
      c.assignedUserId = actor
      return prev === null ? { kind: 'claimed' } : { kind: 'taken_over', previousUserId: prev }
    },
    async assign(rid, cid, target) {
      const c = conv(rid, cid)
      if (!c) return { kind: 'not_found' }
      const ok = target === null || world.tenants.some((t) => t.userId === target && t.restaurantId === rid && ['admin', 'staff'].includes(t.role))
      if (!ok) return { kind: 'invalid_target' }
      if (c.assignedUserId === target) return { kind: 'unchanged' }
      const previousUserId = c.assignedUserId
      world.writes.push(`assign:${cid}:${target}`)
      c.assignedUserId = target
      return { kind: 'assigned', previousUserId }
    },
    async inboxUserIds(rid) {
      return world.tenants.filter((t) => t.restaurantId === rid && ['admin', 'staff'].includes(t.role)).map((t) => t.userId)
    },
  }
}

async function provider(world: FakeStaffInbox, call: ProviderCall): Promise<SendResult> {
  world.calls.push(call)
  if (world.gate) await world.gate
  return world.results.shift() ?? ok()
}

export function fakeStaffInbox(options: { keyring?: InboxKeyring | null; allowSend?: (userId: string) => boolean } = {}): FakeStaffInbox {
  const keyring = InboxKeyring.fromKeys(Buffer.alloc(32, 7), [])
  const world = {
    keyring,
    conversations: [],
    messages: [],
    templates: [],
    consents: [],
    windowsOpen: new Set<string>(),
    tenants: [],
    audit: [],
    logs: [],
    calls: [],
    writes: [],
    results: [],
    gate: null,
    postSendWrite: 'ok',
  } as unknown as FakeStaffInbox
  world.addConversation = (restaurantId, patch = {}) => {
    const c: FakeConversation = {
      id: randomUUID(),
      restaurantId,
      phoneE164: `+99955${String(world.conversations.length).padStart(6, '0')}`,
      contactName: null,
      unreadCount: 0,
      lastInboundAt: new Date().toISOString(),
      lastMessageAt: new Date().toISOString(),
      resolvedAt: null,
      handoffAt: null,
      handoffReason: null,
      memberId: null,
      memberName: null,
      memberUnsubscribed: false,
      assignedUserId: null,
      ...patch,
    }
    world.conversations.push(c)
    world.windowsOpen.add(`${restaurantId}|${c.phoneE164}`)
    return c
  }
  world.addMessage = (conv, patch = {}) => {
    const m: FakeMessage = {
      id: randomUUID(),
      restaurantId: conv.restaurantId,
      conversationId: conv.id,
      kind: 'in',
      automated: false,
      messageType: 'text',
      body: null,
      bodyPurgedAt: null,
      sentAt: new Date().toISOString(),
      status: null as DeliveryStatus | null,
      statusError: null,
      authorUserId: null,
      templateName: null,
      media: null,
      providerMessageId: null,
      retryClaimedAt: null,
      ...patch,
    }
    world.messages.push(m)
    return m
  }
  world.deps = {
    store: store(world),
    templates: {
      async find(rid, id) {
        return world.templates.find((t) => t.restaurantId === rid && t.id === id) ?? null
      },
      async listForPanel(rid) {
        return world.templates.filter((t) => t.restaurantId === rid && ['approved', 'pending'].includes(t.status))
      },
    },
    consent: {
      async consentFor(rid, phone, unsubscribed) {
        return consentStateFrom(world.consents.filter((c) => c.restaurantId === rid && c.phone === phone), unsubscribed)
      },
    },
    windows: {
      async openUntil(rid, phone) {
        return world.windowsOpen.has(`${rid}|${phone}`) ? new Date(Date.now() + 10 * 3600_000).toISOString() : null
      },
    },
    sender: {
      sendText: (target, text) => provider(world, { method: 'sendText', phone: target.phoneE164, text }),
      sendTemplate: (target, template, values) => provider(world, { method: 'sendTemplate', phone: target.phoneE164, templateName: template.name, values: { ...values } }),
    },
    audit: {
      async record(entry) {
        world.audit.push(entry)
      },
    },
    names: {
      async namesFor(ids) {
        return new Map(ids.map((id) => [id, `staff-${id.slice(0, 4)}`]))
      },
    },
    assignment: assignment(world),
    keyring: () => (options.keyring === undefined ? keyring : options.keyring),
    allowSend: options.allowSend ?? (() => true),
    now: () => new Date(),
    log: (level, event, data) => world.logs.push({ level, event, data }),
  }
  return world
}
