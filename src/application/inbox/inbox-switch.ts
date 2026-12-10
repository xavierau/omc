import type { InboxLogFn } from '@/domain/ports/inbox'
import { safeErrorText } from './inbox-cipher'

/**
 * INBOX-001 W2d (spec O7): is the inbox switched on for this restaurant?
 * Every inbox behaviour (storage, handover, contact-us handover, the staff
 * inbox, the whatsapp_messages purge) applies only when it is. Never throws:
 * a failed read counts as OFF, so the restaurant keeps today's bot, and is
 * logged once per read with ids only (R10).
 */
export type InboxSwitchRead = (restaurantId: string) => Promise<boolean>
export type InboxEnabled = (restaurantId: string, log?: InboxLogFn) => Promise<boolean>

export function inboxSwitch(read: InboxSwitchRead, defaultLog: InboxLogFn): InboxEnabled {
  return async (restaurantId, log = defaultLog) => {
    try {
      return (await read(restaurantId)) === true
    } catch (err) {
      log('error', 'inbox.switch_read_failed', { restaurantId, error: safeErrorText(err) })
      return false
    }
  }
}
