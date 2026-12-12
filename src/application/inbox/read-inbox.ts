/**
 * INBOX-001 W2 AC-5 / AC-6 / R13: the inbox list (one page of 50 by last
 * message, filtered by view in SQL), one thread (latest 50, then older pages),
 * the sidebar's unread total and the template panel. Every read is scoped to
 * the actor's restaurant; a foreign conversation reads as not found (R1).
 */
import { conversationChips, type InboxView } from '@/domain/inbox/inbox-views'
import type { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import { replyWindowUntil } from '@/domain/inbox/reply-window'
import { templateSendable, templateVariableNames, type InboxTemplate } from '@/domain/inbox/staff-send-rules'
import type { InboxConversationRow, InboxCursor } from '@/domain/ports/staff-inbox'
import {
  LIST_PREVIEW_CHARS,
  encodeCursor,
  openBody,
  toMediaDto,
  toMessageDto,
  type InboxConversationSummaryDto,
  type InboxThreadDto,
} from './inbox-dto'
import { notFound, requireKeyring, type InboxActor, type StaffInboxDeps } from './staff-inbox-types'

export const INBOX_PAGE_SIZE = 50
export const THREAD_PAGE_SIZE = 50

function preview(row: InboxConversationRow, keyring: InboxKeyring): InboxConversationSummaryDto['preview'] {
  if (!row.last) return null
  const text = openBody(keyring, row.last.body)
  return {
    direction: row.last.kind,
    automated: row.last.automated,
    type: row.last.messageType,
    text: text === null ? null : Array.from(text).slice(0, LIST_PREVIEW_CHARS).join(''),
    purged: row.last.bodyPurgedAt !== null,
    templateName: row.last.templateName,
    status: row.last.status,
    media: toMediaDto(row.last.media),
  }
}

interface SummaryContext {
  keyring: InboxKeyring
  now: Date
  names: Map<string, string>
  viewerUserId: string
}

function toSummary(row: InboxConversationRow, { keyring, now, names, viewerUserId }: SummaryContext): InboxConversationSummaryDto {
  return {
    id: row.id,
    phone: row.phoneE164,
    contactName: row.contactName,
    memberId: row.memberId,
    memberName: row.memberName,
    lastMessageAt: row.lastMessageAt,
    preview: preview(row, keyring),
    chips: conversationChips(row, now),
    assigneeUserId: row.assignedUserId,
    assigneeName: row.assignedUserId ? (names.get(row.assignedUserId) ?? null) : null,
    isMine: row.assignedUserId !== null && row.assignedUserId === viewerUserId,
  }
}

/** INBOX-002 D5: one name lookup per distinct id; a failed lookup shows no names, never fails the read. */
async function namesOf(deps: StaffInboxDeps, ids: Array<string | null>): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))]
  return unique.length > 0 ? deps.names.namesFor(unique).catch(() => new Map<string, string>()) : new Map<string, string>()
}

/** The actor's user id decides the 'mine' view (INBOX-002 AC-5). */
export async function listInbox(deps: StaffInboxDeps, actor: InboxActor, view: InboxView, before: InboxCursor | null) {
  const keyring = requireKeyring(deps)
  const rows = await deps.store.list(actor.restaurantId, view, before, INBOX_PAGE_SIZE + 1, actor.userId)
  const page = rows.slice(0, INBOX_PAGE_SIZE)
  const last = page[page.length - 1]
  const now = deps.now()
  const names = await namesOf(deps, page.map((row) => row.assignedUserId))
  const context = { keyring, now, names, viewerUserId: actor.userId }
  return {
    conversations: page.map((row) => toSummary(row, context)),
    nextCursor: rows.length > INBOX_PAGE_SIZE && last ? encodeCursor({ at: last.lastMessageAt, id: last.id }) : null,
  }
}

/** The actor's user id decides `isMine` (INBOX-002 W2, threat R3). */
export async function getInboxThread(
  deps: StaffInboxDeps,
  actor: InboxActor,
  conversationId: string,
  before: InboxCursor | null
): Promise<InboxThreadDto> {
  const keyring = requireKeyring(deps)
  const { restaurantId } = actor
  const conv = await deps.store.findConversation(restaurantId, conversationId)
  if (!conv) throw notFound()
  const [rows, openUntil] = await Promise.all([
    deps.store.messagesPage(restaurantId, conversationId, before, THREAD_PAGE_SIZE + 1),
    deps.windows.openUntil(restaurantId, conv.phoneE164),
  ])
  const page = rows.slice(0, THREAD_PAGE_SIZE)
  const authors = [...new Set([...page.map((m) => m.authorUserId), conv.assignedUserId].filter((id): id is string => id !== null))]
  const names = authors.length > 0 ? await deps.names.namesFor(authors) : new Map<string, string>()
  const oldest = page[page.length - 1]
  return {
    conversation: {
      id: conv.id,
      phone: conv.phoneE164,
      contactName: conv.contactName,
      memberId: conv.memberId,
      memberName: conv.memberName,
      unread: conv.unreadCount,
      awaitingStaff: conv.handoffAt !== null && conv.resolvedAt === null,
      handoffReason: conv.handoffReason,
      resolved: conv.resolvedAt !== null,
      window: replyWindowUntil(openUntil, deps.now()),
      assigneeUserId: conv.assignedUserId,
      assigneeName: conv.assignedUserId ? (names.get(conv.assignedUserId) ?? null) : null,
      isMine: conv.assignedUserId !== null && conv.assignedUserId === actor.userId,
    },
    messages: page.map((row) => toMessageDto(row, keyring, names)).reverse(),
    olderCursor: rows.length > THREAD_PAGE_SIZE && oldest ? encodeCursor({ at: oldest.sentAt, id: oldest.id }) : null,
  }
}

export async function inboxUnreadTotal(deps: StaffInboxDeps, restaurantId: string): Promise<number> {
  requireKeyring(deps)
  return deps.store.unreadTotal(restaurantId)
}

export interface InboxTemplateDto {
  id: string
  name: string
  language: string
  category: InboxTemplate['category']
  status: string
  bodyText: string | null
  variables: string[]
  sendable: boolean
}

/** AC-7: approved templates with their body variables; pending ones listed but not sendable. */
export async function listInboxTemplates(deps: StaffInboxDeps, restaurantId: string): Promise<InboxTemplateDto[]> {
  requireKeyring(deps)
  const templates = await deps.templates.listForPanel(restaurantId)
  return templates.map((t) => ({
    id: t.id,
    name: t.name,
    language: t.language,
    category: t.category,
    status: t.status,
    bodyText: t.bodyText,
    variables: templateVariableNames(t),
    sendable: templateSendable(t),
  }))
}
