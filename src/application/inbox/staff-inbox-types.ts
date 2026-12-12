import type { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import type { InboxLogFn } from '@/domain/ports/inbox'
import type {
  InboxAssignmentStore,
  InboxAudit,
  InboxAuditAction,
  InboxAuditEntry,
  InboxConsentReader,
  InboxTemplateStore,
  InboxWindowReader,
  StaffInboxStore,
  StaffNameLookup,
  StaffWhatsAppSender,
} from '@/domain/ports/staff-inbox'
import { safeErrorText } from './inbox-cipher'

/** INBOX-001 W2: everything the staff inbox use cases need (composition root: staff-inbox-deps.ts). */
export interface StaffInboxDeps {
  store: StaffInboxStore
  templates: InboxTemplateStore
  consent: InboxConsentReader
  windows: InboxWindowReader
  sender: StaffWhatsAppSender
  audit: InboxAudit
  names: StaffNameLookup
  /** INBOX-002 D2: claim, reassign/unassign and the picker's user ids. */
  assignment: InboxAssignmentStore
  /** Null when INBOX_ENCRYPTION_KEY is missing or invalid: the inbox is unavailable (R3). */
  keyring(): InboxKeyring | null
  /** R14: one staff send (text, template, retry) for this user; false over 30 a minute. */
  allowSend(userId: string): boolean
  now(): Date
  log: InboxLogFn
}

/** The signed-in staff member and their current restaurant (from getTenantContext). */
export interface InboxActor {
  userId: string
  restaurantId: string
}

/** A refusal the route answers with `status` and `{ error: code, ...extra }`. */
export class InboxRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(code)
    this.name = 'InboxRequestError'
  }
}

export const notFound = (): InboxRequestError => new InboxRequestError(404, 'not_found')

export function requireKeyring(deps: Pick<StaffInboxDeps, 'keyring'>): InboxKeyring {
  const keyring = deps.keyring()
  if (!keyring) throw new InboxRequestError(503, 'inbox_unavailable')
  return keyring
}

/** R11: one audit row; a failed write is logged (ids only) and never undoes or fails the action. INBOX-002 R5: assignment rows carry old and new assignee ids. */
export async function audit(
  deps: Pick<StaffInboxDeps, 'audit' | 'log'>,
  actor: InboxActor,
  action: InboxAuditAction,
  conversationId: string,
  messageId: string | null,
  assignment?: InboxAuditEntry['assignment']
): Promise<void> {
  try {
    await deps.audit.record({ action, actorUserId: actor.userId, restaurantId: actor.restaurantId, conversationId, messageId, ...(assignment ? { assignment } : {}) })
  } catch (err) {
    deps.log('error', 'inbox.audit_failed', { restaurantId: actor.restaurantId, conversationId, action, error: safeErrorText(err) })
  }
}
