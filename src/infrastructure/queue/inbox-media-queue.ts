/**
 * INBOX-003 D3: the `inbox-media` queue (handler-injection variant, as
 * agent-reply-queue.ts). One job per stored pilot photo / voice note, job id =
 * the inbox message id, so a duplicate enqueue is a no-op. Up to 3 attempts
 * with exponential backoff; the processor learns whether an attempt is the
 * last one, so the final failure marks the media failed and still routes the
 * caption (AC-11) instead of throwing.
 *
 * The processor is injected by the worker's composition root
 * (scripts/start-worker.ts); this module knows only BullMQ. Job data holds the
 * provider media id: logs here carry job ids and error names only (R8).
 */
import { Queue, Worker, type Job } from 'bullmq'
import { parseRedisUrl, redisUrl } from '@/infrastructure/redis/connection'
import type { InboxMediaJob } from '@/domain/inbox/inbox-media-ports'

export const INBOX_MEDIA_QUEUE = 'inbox-media'
export const INBOX_MEDIA_ATTEMPTS = 3
export const INBOX_MEDIA_BACKOFF_MS = 2_000
const CONCURRENCY = 3
/** A 16 MB download plus upload stays well inside this; a stalled one times out first (30 s per request). */
const LOCK_DURATION_MS = 120_000

export interface InboxMediaAttemptInfo {
  final: boolean
}

export type InboxMediaProcessor = (job: InboxMediaJob, attempt: InboxMediaAttemptInfo) => Promise<unknown>

function getRedisConnection() {
  return { ...parseRedisUrl(redisUrl()), maxRetriesPerRequest: null as null }
}

let queue: Queue<InboxMediaJob> | null = null

export function getInboxMediaQueue(): Queue<InboxMediaJob> {
  if (!queue) queue = new Queue<InboxMediaJob>(INBOX_MEDIA_QUEUE, { connection: getRedisConnection() })
  return queue
}

export function inboxMediaJobId(job: Pick<InboxMediaJob, 'restaurantId' | 'messageId'>): string {
  return `inbox-media-${job.restaurantId}-${job.messageId}`
}

export async function addInboxMediaJob(job: InboxMediaJob): Promise<void> {
  await getInboxMediaQueue().add('media', job, {
    jobId: inboxMediaJobId(job),
    attempts: INBOX_MEDIA_ATTEMPTS,
    backoff: { type: 'exponential', delay: INBOX_MEDIA_BACKOFF_MS },
    removeOnComplete: { count: 200 },
    removeOnFail: { count: 1000 },
  })
}

/** BullMQ's attemptsMade counts the attempts that already failed. */
export function attemptInfo(job: Pick<Job<InboxMediaJob>, 'attemptsMade' | 'opts'>): InboxMediaAttemptInfo {
  const attempts = job.opts.attempts ?? 1
  return { final: job.attemptsMade + 1 >= attempts }
}

export function dispatchInboxMediaJob(process: InboxMediaProcessor, job: Pick<Job<InboxMediaJob>, 'data' | 'attemptsMade' | 'opts'>) {
  return process(job.data, attemptInfo(job))
}

let worker: Worker<InboxMediaJob> | null = null

export function ensureWorkerStarted(process: InboxMediaProcessor): void {
  if (worker) return
  worker = new Worker<InboxMediaJob>(INBOX_MEDIA_QUEUE, (job) => dispatchInboxMediaJob(process, job), {
    connection: getRedisConnection(),
    concurrency: CONCURRENCY,
    lockDuration: LOCK_DURATION_MS,
  })
  worker.on('failed', (job, err) => {
    console.error(`[InboxMediaQueue] Job ${job?.id} failed: ${err.name}`)
  })
  console.log('[InboxMediaQueue] Worker started')
}

export function getWorker(): Worker<InboxMediaJob> | null {
  return worker
}

/**
 * No Redis (dev, tests): the same processor in this process, up to the same
 * number of attempts with the same backoff. Never awaited by the webhook
 * (the caller defers it past the response); every error is logged here.
 */
export async function runInboxMediaInline(
  process: InboxMediaProcessor,
  job: InboxMediaJob,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<void> {
  for (let attempt = 1; attempt <= INBOX_MEDIA_ATTEMPTS; attempt += 1) {
    try {
      await process(job, { final: attempt === INBOX_MEDIA_ATTEMPTS })
      return
    } catch (err) {
      if (attempt === INBOX_MEDIA_ATTEMPTS) {
        console.error(`[InboxMediaQueue] inline job ${job.messageId} failed: ${err instanceof Error ? err.name : 'unknown'}`)
        return
      }
      await sleep(INBOX_MEDIA_BACKOFF_MS * 2 ** (attempt - 1))
    }
  }
}
