/**
 * BOOK-016 (threat R71, R73): linking a restaurant's existing provider account.
 *
 * - PaymentLinkStateStore: the OAuth `state` of one link attempt, kept server
 *   side by its SHA-256 only, bound to the admin and restaurant that started
 *   it, single use, short lived (R71).
 * - PaymentLinkAudit: who linked which provider account to which restaurant,
 *   and when (R73).
 */
import type { PaymentProviderCode } from './payment-gateway'

export interface PaymentLinkState {
  userId: string
  restaurantId: string
  providerCode: PaymentProviderCode
  expiresAt: Date
}

export interface PaymentLinkStateStore {
  create(input: PaymentLinkState & { stateHash: string; createdAt: Date }): Promise<void>
  /**
   * Marks the state used and returns what it was bound to. Atomic: of two concurrent consumes of one
   * state, at most one gets it. Null when the state is unknown or was already used.
   */
  consume(stateHash: string, at: Date): Promise<PaymentLinkState | null>
}

export interface PaymentLinkAuditEntry {
  userId: string
  restaurantId: string
  accountId: string
  providerCode: PaymentProviderCode
  providerAccountId: string
  at: Date
}

export interface PaymentLinkAudit {
  record(entry: PaymentLinkAuditEntry): Promise<void>
}
