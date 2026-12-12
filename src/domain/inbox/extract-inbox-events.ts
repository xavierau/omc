import { buildInboundContent, type InboundContent } from './inbound-content'
import { formatStatusError, isDeliveryStatus, type DeliveryStatus } from './delivery-status'

/**
 * INBOX-001 R4: every inbound message and every delivery status of ONE webhook
 * POST, across all entries and changes (Meta envelope), or the single Kapso
 * flat/v2 message. Kept apart from the routing parser, which returns only the
 * first message and routes a button by its id; the inbox stores what the diner
 * saw (the title). A Kapso v2 OUTBOUND message (a status or an echo) is never
 * an inbound message here.
 */
export interface InboxInboundEvent {
  readonly providerMessageId: string
  readonly from: string
  readonly timestampRaw: string | null
  readonly contactName: string | null
  readonly content: InboundContent
}

export interface InboxStatusEvent {
  readonly providerMessageId: string
  readonly status: DeliveryStatus
  /** "<code> <title>", ≤200 chars, failed only. */
  readonly error: string | null
}

export interface InboxWebhookEvents {
  readonly inbound: InboxInboundEvent[]
  readonly statuses: InboxStatusEvent[]
}

type Obj = Record<string, unknown>

function obj(value: unknown): Obj | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function metaValues(body: Obj): Obj[] {
  return list(body.entry).flatMap((entry) =>
    list(obj(entry)?.changes).map((change) => obj(obj(change)?.value)).filter((v): v is Obj => v !== null)
  )
}

function toInbound(message: Obj, contactName: string | null): InboxInboundEvent | null {
  const id = str(message.id)
  const from = str(message.from)
  if (!id || !from) return null
  return { providerMessageId: id, from, timestampRaw: str(message.timestamp), contactName, content: buildInboundContent(message) }
}

function profileNameFor(value: Obj, from: unknown): string | null {
  const contacts = list(value.contacts).map(obj).filter((c): c is Obj => c !== null)
  const match = contacts.find((c) => c.wa_id === from) ?? contacts[0]
  return str(obj(match?.profile)?.name)
}

function metaInbound(values: Obj[]): InboxInboundEvent[] {
  return values.flatMap((value) =>
    list(value.messages).map(obj).filter((m): m is Obj => m !== null)
      .map((m) => toInbound(m, profileNameFor(value, m.from)))
      .filter((e): e is InboxInboundEvent => e !== null)
  )
}

function flatInbound(body: Obj): InboxInboundEvent[] {
  const message = obj(body.message)
  if (!message || obj(message.kapso)?.direction === 'outbound') return []
  const event = toInbound(message, str(obj(body.conversation)?.contact_name))
  return event ? [event] : []
}

function toStatus(raw: unknown): InboxStatusEvent | null {
  const status = obj(raw)
  const id = str(status?.id)
  if (!status || !id || !isDeliveryStatus(status.status) || status.status === 'pending') return null
  const first = obj(list(status.errors)[0])
  const code = typeof first?.code === 'number' || typeof first?.code === 'string' ? first.code : null
  const error = status.status === 'failed' ? formatStatusError(code, str(first?.title)) : null
  return { providerMessageId: id, status: status.status, error }
}

/** Kapso v2 outbound: the current status entry (as webhooks-kapso-v2 picks it), else one built from message fields. */
function flatStatuses(body: Obj): InboxStatusEvent[] {
  const message = obj(body.message)
  const kapso = obj(message?.kapso)
  if (message && kapso?.direction === 'outbound') {
    const history = list(kapso.statuses).map(obj).filter((s): s is Obj => s !== null)
    const current = [...history].reverse().find((s) => s.status === kapso.status) ?? history[history.length - 1]
    const event = toStatus(current ?? { id: message.id, status: kapso.status })
    return event ? [event] : []
  }
  const legacy = obj(body.message_status) ?? (body.event === 'message_status' ? obj(body.data) : null)
  const event = legacy ? toStatus(legacy) : null
  return event ? [event] : []
}

export function extractInboxEvents(body: unknown): InboxWebhookEvents {
  const root = obj(body)
  if (!root) return { inbound: [], statuses: [] }
  const values = metaValues(root)
  if (values.length > 0) {
    const statuses = values.flatMap((v) => list(v.statuses).map(toStatus)).filter((s): s is InboxStatusEvent => s !== null)
    return { inbound: metaInbound(values), statuses }
  }
  return { inbound: flatInbound(root), statuses: flatStatuses(root) }
}
