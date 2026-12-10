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
import { applyInboxStatuses } from './apply-inbox-statuses'
import { defaultInboxCipher } from './inbox-cipher'
import type { IngestInboxDeps } from './ingest-inbox-webhook'
import { recordAutomatedSend, type RecordAutomatedSendDeps } from './record-automated-send'
import type { SendRecorder } from '@/infrastructure/whatsapp/inbox-mirror'

export function ingestInboxDeps(): IngestInboxDeps {
  return {
    cipher: defaultInboxCipher,
    recordInbound: recordInboxInbound,
    applyStatuses: (restaurantId, events) =>
      applyInboxStatuses(restaurantId, events, { find: findInboxOutboundStatus, update: updateInboxOutboundStatus, park: parkInboxStatus }),
    now: () => new Date(),
  }
}

export function recordAutomatedSendDeps(): RecordAutomatedSendDeps {
  return {
    cipher: defaultInboxCipher,
    restaurantFor: restaurantIdForPhoneNumberId,
    record: recordInboxAutomated,
    now: () => new Date(),
  }
}

/** R9: the recorder the port decorator calls after each successful send (provider-factory.ts). */
export function automatedSendRecorder(): SendRecorder {
  const deps = recordAutomatedSendDeps()
  return (phoneNumberId, to, content, result) => recordAutomatedSend({ phoneNumberId, to, content, result }, deps)
}
