// INBOX-003 D3: the inbox-media queue (≤3 attempts with backoff, job id per
// message, last-attempt flag) and the no-Redis enqueuer (deferred, never awaited).
import { createServer, type Server } from 'node:net'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { add, getJob, upsertJobScheduler, Worker, Queue, real } = vi.hoisted(() => {
  const add = vi.fn()
  const getJob = vi.fn()
  const upsertJobScheduler = vi.fn()
  return {
    add,
    getJob,
    upsertJobScheduler,
    real: { queue: null as null | (new (name: string, opts: unknown) => unknown) },
    Worker: vi.fn(function Worker() {
      return { on: vi.fn() }
    }),
    Queue: vi.fn(),
  }
})
vi.mock('bullmq', async (importOriginal) => {
  const actual = await importOriginal<typeof import('bullmq')>()
  real.queue = actual.Queue as unknown as new (name: string, opts: unknown) => unknown
  Queue.mockImplementation(function MockQueue(name: string, opts: unknown) {
    return process.env.INBOX_MEDIA_QUEUE_TEST_REAL === '1' && real.queue ? new real.queue(name, opts) : { add, getJob, upsertJobScheduler }
  })
  return { ...actual, Queue, Worker }
})
vi.mock('@/app/api/webhooks/whatsapp/inbox-media-handlers', () => ({ inboxMediaProcessor: vi.fn() }))

import {
  addInboxMediaJob,
  attemptInfo,
  dispatchInboxMediaJob,
  ensureInboxMediaSweepScheduler,
  ensureWorkerStarted,
  INBOX_MEDIA_QUEUE,
  INBOX_MEDIA_SWEEP_EVERY_MS,
  requeueInboxMediaJob,
  runInboxMediaInline,
} from '../inbox-media-queue'
import { inboxMediaEnqueuer } from '@/app/api/webhooks/whatsapp/inbox-media-enqueue'
import type { InboxMediaJob } from '@/domain/inbox/inbox-media-ports'

const JOB: InboxMediaJob = { restaurantId: 'rest-a', messageId: 'row-1', providerMediaId: 'kapso-1', phoneNumberId: 'pn-1', kind: 'audio' }

beforeEach(() => vi.clearAllMocks())

describe('inbox-media queue', () => {
  it('one job per message, 3 attempts, exponential backoff', async () => {
    await addInboxMediaJob(JOB)
    expect(add).toHaveBeenCalledWith('media', JOB, expect.objectContaining({
      jobId: 'inbox-media-rest-a-row-1',
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
    }))
  })

  it('the last attempt is flagged final (attemptsMade counts failed attempts)', () => {
    expect(attemptInfo({ attemptsMade: 0, opts: { attempts: 3 } })).toEqual({ final: false })
    expect(attemptInfo({ attemptsMade: 2, opts: { attempts: 3 } })).toEqual({ final: true })
    const process = vi.fn(async () => 'ok')
    dispatchInboxMediaJob({ process }, { name: 'media', data: JOB, attemptsMade: 1, opts: { attempts: 3 } })
    expect(process).toHaveBeenCalledWith(JOB, { final: false })
  })

  it('the worker listens on inbox-media with a blocking-safe connection (maxRetriesPerRequest null)', () => {
    ensureWorkerStarted({ process: vi.fn() })
    expect(Worker).toHaveBeenCalledWith(INBOX_MEDIA_QUEUE, expect.any(Function), expect.objectContaining({ concurrency: 3, connection: expect.objectContaining({ maxRetriesPerRequest: null }) }))
  })

  it('inline: up to 3 attempts with backoff, the last one final, errors swallowed and logged', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sleeps: number[] = []
    const process = vi.fn<(job: InboxMediaJob, attempt: { final: boolean }) => Promise<string>>(async () => { throw new Error('x') })
    await runInboxMediaInline(process, JOB, async (ms) => void sleeps.push(ms))
    expect(process.mock.calls.map((c) => c[1])).toEqual([{ final: false }, { final: false }, { final: true }])
    expect(sleeps).toEqual([2000, 4000])
    expect(err.mock.calls.flat().join(' ')).not.toContain('kapso-1')
  })
})

describe('inboxMediaEnqueuer', () => {
  it('with Redis: a queue job', async () => {
    const enqueue = vi.fn(async () => undefined)
    await inboxMediaEnqueuer({ redis: true, enqueue })(JOB)
    expect(enqueue).toHaveBeenCalledWith(JOB)
  })

  it('without Redis: deferred, and the enqueue returns before the job runs', async () => {
    const deferred: Array<() => Promise<void>> = []
    const process = vi.fn(async () => undefined)
    await inboxMediaEnqueuer({ redis: false, defer: (w) => void deferred.push(w), processor: () => process })(JOB)
    expect(process).not.toHaveBeenCalled()
    await deferred[0]()
    expect(process).toHaveBeenCalledWith(JOB, { final: false })
  })
})

// INBOX-003 W1a-fix1 F2: the producer (used from the webhook) fails fast when
// Redis is down; it never queues the command offline waiting forever.
describe('producer connection (F2)', () => {
  it('enableOfflineQueue false, a finite maxRetriesPerRequest and a bounded connect timeout', async () => {
    vi.resetModules()
    await (await import('../inbox-media-queue')).addInboxMediaJob(JOB)
    const opts = Queue.mock.calls.at(-1)?.[1] as { connection: Record<string, unknown> }
    expect(opts.connection).toMatchObject({ enableOfflineQueue: false, maxRetriesPerRequest: 1 })
    expect(opts.connection.connectTimeout).toBeGreaterThan(0)
    expect(opts.connection.connectTimeout).toBeLessThanOrEqual(3000)
  })

  describe('with a real BullMQ queue and an unreachable Redis', () => {
    let blackhole: Server
    beforeEach(() => {
      vi.stubEnv('INBOX_MEDIA_QUEUE_TEST_REAL', '1')
      vi.resetModules()
    })
    afterEach(async () => {
      vi.unstubAllEnvs()
      blackhole?.close()
    })

    it.each([
      ['refused (nothing listening)', async () => 'redis://127.0.0.1:1'],
      ['blackholed (accepts, never answers)', async () => {
        blackhole = createServer(() => {})
        await new Promise<void>((r) => blackhole.listen(0, '127.0.0.1', () => r()))
        const address = blackhole.address()
        return `redis://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
      }],
    ])('%s: addInboxMediaJob rejects in under 3 s', async (_, url) => {
      vi.stubEnv('REDIS_URL', await url())
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const queue = await import('../inbox-media-queue')
      const t0 = Date.now()
      await expect(queue.addInboxMediaJob(JOB)).rejects.toThrow()
      expect(Date.now() - t0).toBeLessThan(3000)
      await queue.closeInboxMediaQueue()
    }, 10_000)
  })
})

// F1 backstop plumbing: the sweep's re-enqueue under the same job id, and its schedule on the worker.
describe('requeueInboxMediaJob / sweep schedule', () => {
  it('no job with this id → added under the same job id', async () => {
    getJob.mockResolvedValueOnce(undefined)
    await requeueInboxMediaJob(JOB)
    expect(getJob).toHaveBeenCalledWith('inbox-media-rest-a-row-1')
    expect(add).toHaveBeenCalledWith('media', JOB, expect.objectContaining({ jobId: 'inbox-media-rest-a-row-1' }))
  })

  it('a job still waiting / active / delayed → left alone (it will run)', async () => {
    for (const state of ['waiting', 'active', 'delayed', 'prioritized', 'waiting-children']) {
      getJob.mockResolvedValueOnce({ getState: async () => state, remove: vi.fn() })
      await requeueInboxMediaJob(JOB)
    }
    expect(add).not.toHaveBeenCalled()
  })

  it('a finished job (completed / failed) is removed, then added again', async () => {
    const remove = vi.fn(async () => undefined)
    getJob.mockResolvedValueOnce({ getState: async () => 'failed', remove })
    await requeueInboxMediaJob(JOB)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledTimes(1)
  })

  it('the sweep runs every 5 minutes on the inbox-media worker, dispatched by job name', async () => {
    await ensureInboxMediaSweepScheduler()
    expect(INBOX_MEDIA_SWEEP_EVERY_MS).toBe(5 * 60 * 1000)
    expect(upsertJobScheduler).toHaveBeenCalledWith('inbox-media-stale-sweep', { every: INBOX_MEDIA_SWEEP_EVERY_MS }, expect.objectContaining({ name: 'sweep' }))
    const process = vi.fn()
    const sweep = vi.fn(async () => ({}))
    await dispatchInboxMediaJob({ process, sweep }, { name: 'sweep', data: { sweep: true }, attemptsMade: 0, opts: {} })
    expect(sweep).toHaveBeenCalledTimes(1)
    expect(process).not.toHaveBeenCalled()
  })
})
