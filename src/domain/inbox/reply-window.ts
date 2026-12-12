/**
 * INBOX-001 (for W2, ported from ebclub EB-020): the 24-hour customer-service
 * window as the inbox shows it. It opens at the diner's last inbound message.
 * Free text is allowed while it is open; in its last 4 hours it is "closing"
 * (a warning, still sendable); after that only an approved template may be
 * sent. A conversation with no inbound message has a closed window.
 * The send-time authority stays conversation_windows (R14).
 */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000
export const CLOSING_THRESHOLD_MINUTES = 240

export type WindowState = 'open' | 'closing' | 'closed'

export interface ReplyWindow {
  readonly state: WindowState
  /** When the window closes (ISO); null when no diner message ever opened it. */
  readonly closesAt: string | null
  readonly remainingMinutes: number
}

export function replyWindow(lastInboundAt: string | null, now: Date): ReplyWindow {
  if (lastInboundAt === null) return { state: 'closed', closesAt: null, remainingMinutes: 0 }
  const closesAtMs = Date.parse(lastInboundAt) + REPLY_WINDOW_MS
  const closesAt = new Date(closesAtMs).toISOString()
  const remainingMs = closesAtMs - now.getTime()
  if (remainingMs <= 0) return { state: 'closed', closesAt, remainingMinutes: 0 }
  const remainingMinutes = Math.floor(remainingMs / 60_000)
  const state = remainingMinutes <= CLOSING_THRESHOLD_MINUTES ? 'closing' : 'open'
  return { state, closesAt, remainingMinutes }
}

/**
 * INBOX-002 W2 r3 R1: the first instant (ms) replyWindow() reports 'closing' for a window closing at `closesAtMs`.
 * remainingMinutes is floored, so 'closing' starts once less than THRESHOLD + 1 whole minutes remain.
 */
export function closingStartsAtMs(closesAtMs: number): number {
  return closesAtMs - (CLOSING_THRESHOLD_MINUTES + 1) * 60_000 + 1
}

export function windowAllowsFreeText(window: ReplyWindow): boolean {
  return window.state !== 'closed'
}

/** W2: the same window read from conversation_windows' expires_at (the send-time authority, R14); null = closed. */
export function replyWindowUntil(closesAt: string | null, now: Date): ReplyWindow {
  if (closesAt === null) return { state: 'closed', closesAt: null, remainingMinutes: 0 }
  return replyWindow(new Date(Date.parse(closesAt) - REPLY_WINDOW_MS).toISOString(), now)
}
