/**
 * INBOX-003 D3: the `inbox-media` queue (handler-injection variant, as
 * agent-reply-queue.ts). One job per stored pilot photo / voice note, job id =
 * the inbox message id, so a duplicate enqueue is a no-op. Up to 3 attempts
 * with exponential backoff; the processor learns whether an attempt is the
 * last one, so the final failure marks the media failed and still routes the
 * caption (AC-11) instead of throwing.
 *
 * W1a-fix1:
 *   - F2: the producer connection (used from the webhook) fails fast, as
 *     email-queue.ts's: no offline queue, one retry per request, a bounded
 *     connect timeout, and a timeout raced on top. A Redis outage rejects the
 *     enqueue in about 2.5 s instead of holding the webhook open; the worker
 *     keeps maxRetriesPerRequest null for its blocking commands.
 *   - F1 backstop: requeueInboxMediaJob (the stale-pending sweep's re-enqueue
 *     under the same job id) and a 5-minute `sweep` job scheduler on this
 *     queue, so the sweep runs wherever the worker runs.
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
export const INBOX_MEDIA_SWEEP_EVERY_MS = 5 * 60 * 1000
const SWEEP_SCHEDULER_ID = 'inbox-media-stale-sweep'
const CONCURRENCY = 3
/** A 16 MB download plus upload stays well inside this; a stalled one times out first (30 s per request). */
const LOCK_DURATION_MS = 120_000
const PRODUCER_CONNECT_TIMEOUT_MS = 2_000
const PRODUCER_CALL_TIMEOUT_MS = 2_500

export interface InboxMediaAttemptInfo {
  final: boolean
}

export type InboxMediaProcessor = (job: InboxMediaJob, attempt: InboxMediaAttemptInfo) => Promise<unknown>

export interface InboxMediaWorkerHandlers {
  process: InboxMediaProcessor
  /** The stale-pending sweep (F1 backstop), run by the `sweep` scheduler job. */
  sweep?: () => Promise<unknown>
}

export type InboxMediaQueueData = InboxMediaJob | { sweep: true }

/** Required for the worker's blocking commands. */
function getWorkerRedisConnection() {
  return { ...parseRedisUrl(redisUrl()), maxRetriesPerRequest: null as null }
}

/** F2: fail fast instead of queueing the command offline (see file header). */
function getProducerRedisConnection() {
  return { ...parseRedisUrl(redisUrl()), enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: PRODUCER_CONNECT_TIMEOUT_MS }
}

let queue: Queue<InboxMediaQueueData> | null = null

export function getInboxMediaQueue(): Queue<InboxMediaQueueData> {
  if (!queue) queue = new Queue<InboxMediaQueueData>(INBOX_MEDIA_QUEUE, { connection: getProducerRedisConnection() })
  return queue
}

/** Closes the producer connection (worker shutdown, tests). */
export async function closeInboxMediaQueue(): Promise<void> {
  const q = queue
  queue = null
  if (q) await withTimeout(q.close(), 'close').catch(() => undefined)
}

/** Belt-and-braces bound on every producer call: it never holds its caller open. */
function withTimeout<T>(work: Promise<T>, operation: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`inbox-media ${operation} timed out`)), PRODUCER_CALL_TIMEOUT_MS)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

export function inboxMediaJobId(job: Pick<InboxMediaJob, 'restaurantId' | 'messageId'>): string {
  return `inbox-media-${job.restaurantId}-${job.messageId}`
}

export async function addInboxMediaJob(job: InboxMediaJob): Promise<void> {
  await withTimeout(
    getInboxMediaQueue().add('media', job, {
      jobId: inboxMediaJobId(job),
      attempts: INBOX_MEDIA_ATTEMPTS,
      backoff: { type: 'exponential', delay: INBOX_MEDIA_BACKOFF_MS },
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 1000 },
    }),
    'add'
  )
}

const FINISHED = new Set(['completed', 'failed'])

/**
 * F1 backstop: hand a stale pending row to the queue again under the SAME job
 * id. A job that still exists and has not finished (waiting, delayed, active)
 * is left to run; a finished one (whose row is somehow still pending) is
 * removed first, since BullMQ ignores an add whose id it still holds.
 */
export async function requeueInboxMediaJob(job: InboxMediaJob): Promise<void> {
  const existing = await withTimeout(getInboxMediaQueue().getJob(inboxMediaJobId(job)), 'get')
  if (existing) {
    if (!FINISHED.has(await withTimeout(existing.getState(), 'state'))) return
    await withTimeout(existing.remove(), 'remove')
  }
  await addInboxMediaJob(job)
}

/** F1 backstop: the stale-pending sweep every 5 minutes on this queue (idempotent upsert). */
export async function ensureInboxMediaSweepScheduler(): Promise<void> {
  await getInboxMediaQueue().upsertJobScheduler(
    SWEEP_SCHEDULER_ID,
    { every: INBOX_MEDIA_SWEEP_EVERY_MS },
    { name: 'sweep', data: { sweep: true }, opts: { removeOnComplete: { count: 24 }, removeOnFail: { count: 100 } } }
  )
}

/** BullMQ's attemptsMade counts the attempts that already failed. */
export function attemptInfo(job: Pick<Job, 'attemptsMade' | 'opts'>): InboxMediaAttemptInfo {
  const attempts = job.opts.attempts ?? 1
  return { final: job.attemptsMade + 1 >= attempts }
}

export function dispatchInboxMediaJob(handlers: InboxMediaWorkerHandlers, job: Pick<Job<InboxMediaQueueData>, 'name' | 'data' | 'attemptsMade' | 'opts'>) {
  if (job.name === 'sweep') return handlers.sweep ? handlers.sweep() : Promise.resolve(null)
  return handlers.process(job.data as InboxMediaJob, attemptInfo(job))
}

let worker: Worker<InboxMediaQueueData> | null = null

export function ensureWorkerStarted(handlers: InboxMediaWorkerHandlers): void {
  if (worker) return
  worker = new Worker<InboxMediaQueueData>(INBOX_MEDIA_QUEUE, (job) => dispatchInboxMediaJob(handlers, job), {
    connection: getWorkerRedisConnection(),
    concurrency: CONCURRENCY,
    lockDuration: LOCK_DURATION_MS,
  })
  worker.on('failed', (job, err) => {
    console.error(`[InboxMediaQueue] Job ${job?.id} (${job?.name}) failed: ${err.name}`)
  })
  console.log('[InboxMediaQueue] Worker started')
}

export function getWorker(): Worker<InboxMediaQueueData> | null {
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
