/**
 * INBOX-001: the conversation key's phone, E.164 with 8–15 digits — the same
 * shape the inbox_conversations CHECK enforces. Null for anything else, so a
 * caller never writes a row the database would refuse and never builds an
 * error message that carries the raw number (R10).
 */
const E164 = /^\+[0-9]{8,15}$/

export function toInboxPhone(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.replace(/[\s\-()]/g, '')
  const withPlus = cleaned.startsWith('+') ? cleaned : `+${cleaned}`
  return E164.test(withPlus) ? withPlus : null
}

/** A WhatsApp profile name as stored: control characters removed, trimmed, ≤128 code points; null when empty. */
export function toContactName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (cleaned === '') return null
  return Array.from(cleaned).slice(0, 128).join('')
}
