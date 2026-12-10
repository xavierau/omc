/**
 * INBOX-001 R4: the time an inbound message is stored with is the payload's
 * own time (Meta: seconds since epoch as a string; Kapso fallback: ISO), unless
 * it is unreadable (→ now) or in the future (→ now). The conversation's "last"
 * timestamps then only ever move forward (SQL GREATEST).
 */
export function inboundSentAt(raw: string | null | undefined, now: Date): string {
  const at = parseTimestamp(raw)
  if (at === null || at > now.getTime()) return now.toISOString()
  return new Date(at).toISOString()
}

function parseTimestamp(raw: string | null | undefined): number | null {
  if (!raw) return null
  if (/^\d+$/.test(raw)) return Number.parseInt(raw, 10) * 1000
  const ms = Date.parse(raw)
  return Number.isNaN(ms) ? null : ms
}
