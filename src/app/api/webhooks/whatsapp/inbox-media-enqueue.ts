/**
 * INBOX-003 D2 (threat R4): how the webhook hands a pilot photo / voice note
 * to the media job without ever awaiting the download.
 *
 *   - REDIS_URL set: a BullMQ `inbox-media` job (the worker downloads).
 *   - no Redis (dev): the same processor in this process, scheduled with
 *     Next's after() so it starts once the response is sent; outside a
 *     request scope (scripts, tests) it is started without being awaited.
 *     Either way its errors are logged, never thrown into the webhook.
 *
 * The processor's composition (Kapso, Storage, the unmatched-text chain) is
 * loaded lazily, inside the deferred work, so the webhook route's module
 * graph does not grow by the whole routing chain at import time.
 */
import { after } from 'next/server'
import type { InboxMediaJob } from '@/domain/inbox/inbox-media-ports'
import { addInboxMediaJob, runInboxMediaInline, type InboxMediaProcessor } from '@/infrastructure/queue/inbox-media-queue'

export type DeferFn = (work: () => Promise<void>) => void

/** after() when there is a request scope; otherwise a detached start. Never awaits `work`. */
export const deferPastResponse: DeferFn = (work) => {
  const guarded = () => work().catch((err: unknown) => {
    console.error(`[InboxMediaQueue] deferred job failed: ${err instanceof Error ? err.name : 'unknown'}`)
  })
  try {
    after(guarded)
  } catch {
    void Promise.resolve().then(guarded)
  }
}

export interface InboxMediaEnqueueOptions {
  redis?: boolean
  defer?: DeferFn
  processor?: () => InboxMediaProcessor | Promise<InboxMediaProcessor>
  enqueue?: (job: InboxMediaJob) => Promise<void>
}

export function inboxMediaEnqueuer(options: InboxMediaEnqueueOptions = {}): (job: InboxMediaJob) => Promise<void> {
  const redis = options.redis ?? Boolean(process.env.REDIS_URL)
  const enqueue = options.enqueue ?? addInboxMediaJob
  const defer = options.defer ?? deferPastResponse
  const processor = options.processor ?? (async () => (await import('./inbox-media-handlers')).inboxMediaProcessor())
  return async (job) => {
    if (redis) return enqueue(job)
    defer(async () => runInboxMediaInline(await processor(), job))
  }
}
