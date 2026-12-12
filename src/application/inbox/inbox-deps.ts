/**
 * INBOX-001: composition root of the inbox's write side (as agent-deps.ts).
 * Tests replace these with fakes or run them against the local Supabase stack.
 */
import {
  findInboxOutboundStatus,
  parkInboxStatus,
  recordInboxAutomated,
  recordInboxInbound,
  updateInboxOutboundStatus,
} from '@/infrastructure/supabase/repositories/inbox-message-repository'
import { restaurantIdForPhoneNumberId } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import { inboxMediaHandoffRows } from '@/infrastructure/supabase/repositories/inbox-media-repository'
import { readInboxSwitch } from '@/infrastructure/supabase/repositories/inbox-switch-repository'
import { applyInboxStatuses } from './apply-inbox-statuses'
import { defaultInboxCipher } from './inbox-cipher'
import type { IngestInboxDeps } from './ingest-inbox-webhook'
import { inboxSwitch } from './inbox-switch'
import { recordAutomatedSend, type RecordAutomatedSendDeps } from './record-automated-send'
import type { SendRecorder } from '@/infrastructure/whatsapp/inbox-mirror'
import type { InboxLogFn } from '@/domain/ports/inbox'

/** Log lines carry ids and counts only (R10); for callers that have no logger of their own. */
const consoleInboxLog: InboxLogFn = (level, event, data) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...data })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

/** W2d (spec O7): the per-restaurant inbox switch; a failed read is OFF. Every inbox path asks this. */
export const isInboxEnabled = inboxSwitch(readInboxSwitch, consoleInboxLog)

export function ingestInboxDeps(): IngestInboxDeps {
  return {
    cipher: defaultInboxCipher,
    recordInbound: recordInboxInbound,
    applyStatuses: (restaurantId, events) =>
      applyInboxStatuses(restaurantId, events, { find: findInboxOutboundStatus, update: updateInboxOutboundStatus, park: parkInboxStatus }),
    now: () => new Date(),
    // INBOX-003 W1a-fix1 F1: the media hand-off record and the webhook's routing claim.
    mediaRows: inboxMediaHandoffRows,
  }
}

export function recordAutomatedSendDeps(): RecordAutomatedSendDeps {
  return {
    cipher: defaultInboxCipher,
    restaurantFor: restaurantIdForPhoneNumberId,
    inboxEnabled: (restaurantId) => isInboxEnabled(restaurantId),
    record: recordInboxAutomated,
    now: () => new Date(),
  }
}

/** R9: the recorder the port decorator calls after each successful send (provider-factory.ts). */
export function automatedSendRecorder(): SendRecorder {
  const deps = recordAutomatedSendDeps()
  return (phoneNumberId, to, content, result) => recordAutomatedSend({ phoneNumberId, to, content, result }, deps)
}
