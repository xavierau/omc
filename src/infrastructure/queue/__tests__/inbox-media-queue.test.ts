// INBOX-003 D3: the inbox-media queue (≤3 attempts with backoff, job id per
// message, last-attempt flag) and the no-Redis enqueuer (deferred, never awaited).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { add, Worker } = vi.hoisted(() => ({
  add: vi.fn(),
  Worker: vi.fn(function Worker() {
    return { on: vi.fn() }
  }),
}))
vi.mock('bullmq', () => ({
  Queue: vi.fn(function Queue() {
    return { add }
  }),
  Worker,
}))
vi.mock('@/app/api/webhooks/whatsapp/inbox-media-handlers', () => ({ inboxMediaProcessor: vi.fn() }))

import { addInboxMediaJob, attemptInfo, dispatchInboxMediaJob, ensureWorkerStarted, INBOX_MEDIA_QUEUE, runInboxMediaInline } from '../inbox-media-queue'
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
    dispatchInboxMediaJob(process, { data: JOB, attemptsMade: 1, opts: { attempts: 3 } })
    expect(process).toHaveBeenCalledWith(JOB, { final: false })
  })

  it('the worker listens on inbox-media', () => {
    ensureWorkerStarted(vi.fn())
    expect(Worker).toHaveBeenCalledWith(INBOX_MEDIA_QUEUE, expect.any(Function), expect.objectContaining({ concurrency: 3 }))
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
