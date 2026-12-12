import type { SealedText } from '@/domain/inbox/inbox-keyring'
import type { DeliveryStatus } from '@/domain/inbox/delivery-status'
import type { DinerHandoverReason, HandoverReason } from '@/domain/inbox/handover'
import type { InboxMediaKind } from '@/domain/inbox/inbound-media'

/**
 * INBOX-001: the inbox store's ports. Every method takes the restaurant id
 * and the adapter filters by it in SQL (threat R1/R2); nothing is fetched and
 * then compared.
 */
/** Log lines from the inbox carry ids and counts only (threat R10). */
export type InboxLogFn = (level: 'info' | 'warn' | 'error', event: string, data: Record<string, unknown>) => void

export interface InboundRecordInput {
  restaurantId: string
  phoneE164: string
  contactName: string | null
  providerMessageId: string
  sentAtIso: string
  messageType: string
  body: SealedText | null
  /** INBOX-003 D1: a photo or voice note; the row starts with media_status 'pending'. */
  mediaKind?: InboxMediaKind | null
}

export interface InboundRecordResult {
  conversationId: string
  messageId: string
  duplicate: boolean
  handoverActive: boolean
}

export interface AutomatedRecordInput {
  restaurantId: string
  phoneE164: string
  providerMessageId: string
  sentAtIso: string
  messageType: string
  body: SealedText | null
  templateName: string | null
}

/** W2: a staff send; W2c F5: recorded BEFORE the provider call as 'pending', then finished. */
export interface StaffSendRecordInput {
  restaurantId: string
  conversationId: string
  authorUserId: string
  sentAtIso: string
  providerMessageId: string | null
  messageType: string
  body: SealedText | null
  templateName: string | null
  status: DeliveryStatus
  statusError: string | null
}

export interface InboxStatusTarget {
  id: string
  status: DeliveryStatus | null
}

export interface InboxStatusChange {
  status: DeliveryStatus
  error: string | null
}

export interface InboxPruneResult {
  bodiesPurged: number
  conversationsDeleted: number
  waMessagesPurged: number
  /** INBOX-003 D7: message rows whose media fields were cleared (media_status 'purged'). */
  mediaPurged: number
}

export interface InboxHandoverStore {
  isHandoverActive(restaurantId: string, phoneE164: string): Promise<boolean>
  setHandover(restaurantId: string, phoneE164: string, reason: HandoverReason): Promise<void>
  /** O4: the diner-started handover, atomic; true only for the call that moved it from not handed over to handed over. */
  startHandover(restaurantId: string, phoneE164: string, reason: DinerHandoverReason): Promise<boolean>
}
