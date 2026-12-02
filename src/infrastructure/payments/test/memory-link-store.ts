/**
 * BOOK-016: in-memory PaymentLinkStateStore and PaymentLinkAudit with the
 * Supabase adapter's rules (state kept by hash only, consume at most once).
 * Tests only; never wired in production (payment-deps.ts uses
 * payment-link-repository.ts).
 */
import type { PaymentLinkAudit, PaymentLinkAuditEntry, PaymentLinkState, PaymentLinkStateStore } from '@/domain/ports/payment-link'

export class MemoryLinkStateStore implements PaymentLinkStateStore {
  readonly rows = new Map<string, PaymentLinkState & { usedAt: Date | null }>()

  async create(input: PaymentLinkState & { stateHash: string; createdAt: Date }): Promise<void> {
    if (this.rows.has(input.stateHash)) throw new Error('duplicate state')
    const { userId, restaurantId, providerCode, expiresAt } = input
    this.rows.set(input.stateHash, { userId, restaurantId, providerCode, expiresAt, usedAt: null })
  }

  async consume(stateHash: string, at: Date): Promise<PaymentLinkState | null> {
    const row = this.rows.get(stateHash)
    if (!row || row.usedAt) return null
    row.usedAt = at
    const { userId, restaurantId, providerCode, expiresAt } = row
    return { userId, restaurantId, providerCode, expiresAt }
  }
}

export class MemoryLinkAudit implements PaymentLinkAudit {
  readonly entries: PaymentLinkAuditEntry[] = []
  failNext = false

  async record(entry: PaymentLinkAuditEntry): Promise<void> {
    if (this.failNext) {
      this.failNext = false
      throw new Error('audit insert failed')
    }
    this.entries.push({ ...entry })
  }
}
