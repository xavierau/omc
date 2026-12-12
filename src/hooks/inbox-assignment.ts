/**
 * INBOX-002 W2 (spec AC-1..AC-4, UI Feedback States): the assignment actions
 * of the open thread, pure so the rules are tested without a browser.
 *
 *   - Assign to me sends the assignee the user saw as expectedAssigneeUserId
 *     (W1 r2 F2): it takes over from exactly that holder, never from someone
 *     who took the conversation since the screen loaded.
 *   - One request at a time: a second click while one is in flight is ignored.
 *   - Every answer, success or refusal, refreshes the thread and the list.
 */
export type AssignRequest =
  | { kind: 'me'; expectedAssigneeUserId: string | null }
  | { kind: 'user'; userId: string }
  | { kind: 'nobody' }

/** What the UI says after a refused or failed action; null = done. */
export type AssignNotice =
  | { kind: 'race_lost'; name: string | null }
  | { kind: 'failed'; request: AssignRequest }

export interface PostResult {
  status: number
  body: unknown
}

export function assignBody(request: AssignRequest): { userId: string | null; expectedAssigneeUserId?: string | null } {
  if (request.kind === 'me') return { userId: 'me', expectedAssigneeUserId: request.expectedAssigneeUserId }
  return { userId: request.kind === 'user' ? request.userId : null }
}

export function assignNotice(request: AssignRequest, result: PostResult): AssignNotice | null {
  if (result.status === 200) return null
  const body = result.body as { error?: unknown; assigneeName?: unknown } | null
  if (result.status === 409 && body?.error === 'assigned_to_other') {
    return { kind: 'race_lost', name: typeof body.assigneeName === 'string' ? body.assigneeName : null }
  }
  return { kind: 'failed', request }
}

/** Wraps `run` so that a call made while another is in flight returns null without running. */
export function singleFlight<A, R>(run: (arg: A) => Promise<R>): (arg: A) => Promise<R | null> {
  let busy = false
  return async (arg: A) => {
    if (busy) return null
    busy = true
    try {
      return await run(arg)
    } finally {
      busy = false
    }
  }
}

export interface Assigner {
  (request: AssignRequest): Promise<AssignNotice | null>
}

/** POST the request, then refresh; one at a time. */
export function createAssigner(post: (body: ReturnType<typeof assignBody>) => Promise<PostResult>, refresh: () => Promise<void>): Assigner {
  const run = singleFlight(async (request: AssignRequest) => {
    const result = await post(assignBody(request))
    await refresh()
    return assignNotice(request, result)
  })
  return (request) => run(request)
}
