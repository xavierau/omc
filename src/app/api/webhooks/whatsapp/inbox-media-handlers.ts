/**
 * INBOX-003 D3/D4: composition root of the `inbox-media` job (as
 * agent-handler.ts's agentReplyWorkerHandlers). The worker
 * (scripts/start-worker.ts) and the no-Redis inline path both run this
 * processor; tests build ProcessInboxMediaDeps with fakes instead.
 */
import { processInboxMedia, type ProcessInboxMediaDeps } from '@/application/inbox/process-inbox-media'
import { MediaTransientError } from '@/application/inbox/download-inbox-media'
import type { InboxMediaSource } from '@/domain/inbox/inbox-media-ports'
import { loadInboxKeyring } from '@/infrastructure/config/inbox-encryption-config'
import { inboxMediaAiEnabled } from '@/infrastructure/config/inbox-media-config'
import { defaultKapsoMediaSource } from '@/infrastructure/kapso/inbox-media-source'
import type { InboxMediaProcessor } from '@/infrastructure/queue/inbox-media-queue'
import { inboxHandoverStore } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import { inboxMediaRows } from '@/infrastructure/supabase/repositories/inbox-media-repository'
import { inboxMediaObjects } from '@/infrastructure/supabase/storage/inbox-media-store'
import { unmatchedTextMediaRouting } from './media-routing'

/** Both the inbox log shape and the router's (data: unknown); callers pass ids, kinds, buckets and outcomes only (R8). */
export type MediaLogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void

const consoleLog: MediaLogFn = (level, event, data) => {
  const fields = data && typeof data === 'object' ? data : {}
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

/** No KAPSO_API_KEY: every download fails as transient, so the last attempt marks the media failed. */
const noSource: InboxMediaSource = {
  info: async () => {
    throw new MediaTransientError('no_api_key')
  },
  open: async () => {
    throw new MediaTransientError('no_api_key')
  },
}

export function inboxMediaDeps(log: MediaLogFn = consoleLog): ProcessInboxMediaDeps {
  return {
    rows: inboxMediaRows,
    objects: inboxMediaObjects,
    source: defaultKapsoMediaSource() ?? noSource,
    keyring: loadInboxKeyring,
    routing: unmatchedTextMediaRouting({ mediaAi: inboxMediaAiEnabled(), handover: inboxHandoverStore, log }),
    log,
  }
}

export function inboxMediaProcessor(log: MediaLogFn = consoleLog): InboxMediaProcessor {
  return (job, attempt) => processInboxMedia(inboxMediaDeps(log), job, attempt)
}
