import { after } from 'next/server'

// EATS-004 review M4: run work after the HTTP response has been sent, with Next's after(), so a
// slow follow-up does not delay the answer. Outside a request scope (scripts, tests) after()
// throws; the work then runs now and is awaited, so callers behave the same everywhere.
// The work must handle its own errors: after() only logs a rejection.
export async function runAfterResponse(work: () => Promise<unknown>): Promise<void> {
  try {
    after(work)
    return
  } catch {
    // no request scope: run inline below
  }
  await work()
}
