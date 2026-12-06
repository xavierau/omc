// EATS-004 review M4: work that may run after the response is handed to Next's after() inside a
// request, and runs inline (awaited) where there is no request scope (scripts, tests).
import { describe, it, expect, vi } from 'vitest'

const scope = vi.hoisted(() => ({ inRequest: true, handed: [] as unknown[] }))
vi.mock('next/server', () => ({
  after: (task: unknown) => {
    if (!scope.inRequest) throw new Error('`after` was called outside a request scope')
    scope.handed.push(task)
  },
}))

import { runAfterResponse } from '../after-response'

describe('runAfterResponse', () => {
  it('inside a request -> the work goes to after() and is not run now', async () => {
    scope.inRequest = true
    const work = vi.fn(async () => undefined)
    await runAfterResponse(work)
    expect(scope.handed).toEqual([work])
    expect(work).not.toHaveBeenCalled()
  })

  it('outside a request scope -> runs the work now and waits for it', async () => {
    scope.inRequest = false
    const done: string[] = []
    await runAfterResponse(async () => { await Promise.resolve(); done.push('ran') })
    expect(done).toEqual(['ran'])
  })
})
