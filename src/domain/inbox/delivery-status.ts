/**
 * INBOX-001 R5 (ported from ebclub EB-020): delivery receipts arrive out of
 * order, so an outbound inbox message's status only moves forward —
 * pending < sent < delivered < read. `failed` is terminal rather than ranked:
 * it applies over anything except an earlier `failed`, and nothing moves a
 * message off `failed`. An equal status never advances, so a redelivered
 * receipt is a no-op. (`pending` is a staff send in flight, W2.)
 */
export const DELIVERY_STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed'] as const
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]

const RANK: Record<Exclude<DeliveryStatus, 'failed'>, number> = { pending: 0, sent: 1, delivered: 2, read: 3 }

export const MAX_STATUS_ERROR_LENGTH = 200

export function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return typeof value === 'string' && (DELIVERY_STATUSES as readonly string[]).includes(value)
}

export function statusAdvances(next: DeliveryStatus, current: DeliveryStatus | null): boolean {
  if (current === null) return true
  if (current === 'failed') return false
  if (next === 'failed') return true
  return RANK[next] > RANK[current]
}

/** "<code> <title>", trimmed, at most 200 characters; null when neither is present. */
export function formatStatusError(code: string | number | null | undefined, title: string | null | undefined): string | null {
  const text = `${code ?? ''} ${title ?? ''}`.trim()
  return text === '' ? null : Array.from(text).slice(0, MAX_STATUS_ERROR_LENGTH).join('')
}
