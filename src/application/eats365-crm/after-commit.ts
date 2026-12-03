// EATS-001 review G4: work done after a POS RPC has committed (events, the
// member's last visit). The state change already stands, so a failure here is
// logged and the till still gets its success code; an error would make the POS
// retry a call that changed state. Logs carry the step and the error message
// only: never the key, the request or a phone (R2).

export async function afterCommit(at: { route: string; sid: string }, step: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown'
    console.error(`[eats365] ${at.route} sid=${at.sid} after-commit ${step} failed: ${reason}`)
  }
}
