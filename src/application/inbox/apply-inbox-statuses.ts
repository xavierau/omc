import { statusAdvances } from '@/domain/inbox/delivery-status'
import type { InboxStatusEvent } from '@/domain/inbox/extract-inbox-events'
import type { InboxStatusChange, InboxStatusTarget } from '@/domain/ports/inbox'

/**
 * INBOX-001 AC-3 / R5: each delivery receipt moves its outbound inbox message
 * forward only, within the webhook's restaurant. Read the current status,
 * decide with the domain rule, then a compare-and-set update; if another
 * receipt won the race, re-read and decide again (bounded). W2c F4: a receipt
 * for a message the inbox does not hold YET (the mirror and staff sends record
 * after the provider answers) is parked, and the writer that later records
 * that provider id applies it (migration 112); 'exists' means the row appeared
 * meanwhile, so it is read again. Returns how many changed now.
 */
export interface ApplyInboxStatusesDeps {
  find(restaurantId: string, providerMessageId: string): Promise<InboxStatusTarget | null>
  update(restaurantId: string, target: InboxStatusTarget, next: InboxStatusChange): Promise<boolean>
  park(restaurantId: string, event: InboxStatusEvent): Promise<'parked' | 'exists'>
}

const MAX_ATTEMPTS = 3

async function applyOne(restaurantId: string, event: InboxStatusEvent, deps: ApplyInboxStatusesDeps): Promise<boolean> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const target = await deps.find(restaurantId, event.providerMessageId)
    if (!target) {
      if ((await deps.park(restaurantId, event)) === 'parked') return false
      continue // the row appeared while parking: read it again
    }
    if (!statusAdvances(event.status, target.status)) return false
    const next = { status: event.status, error: event.status === 'failed' ? event.error : null }
    if (await deps.update(restaurantId, target, next)) return true
  }
  return false
}

export async function applyInboxStatuses(
  restaurantId: string,
  events: readonly InboxStatusEvent[],
  deps: ApplyInboxStatusesDeps
): Promise<number> {
  let applied = 0
  for (const event of events) {
    if (await applyOne(restaurantId, event, deps)) applied += 1
  }
  return applied
}
