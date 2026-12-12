import { InboxKeyring } from '@/domain/inbox/inbox-keyring'

/**
 * INBOX-001 R3: the inbox keyring from INBOX_ENCRYPTION_KEY (base64, 32
 * bytes) and the optional INBOX_ENCRYPTION_PREVIOUS_KEYS (comma-separated,
 * same form). Null when the current key is missing or invalid: callers then
 * store no body at all — never plaintext — and the bot keeps working. An
 * invalid previous key is dropped, never fatal (it only costs reading old values).
 */
export const INBOX_KEY_ENV = 'INBOX_ENCRYPTION_KEY'
export const INBOX_PREVIOUS_KEYS_ENV = 'INBOX_ENCRYPTION_PREVIOUS_KEYS'

function decodeKey(raw: string): Buffer | null {
  const trimmed = raw.trim()
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null
  const bytes = Buffer.from(trimmed, 'base64')
  return bytes.length === 32 ? bytes : null
}

export function loadInboxKeyring(env: Record<string, string | undefined> = process.env): InboxKeyring | null {
  const raw = env[INBOX_KEY_ENV]
  if (!raw || raw.trim() === '') return null
  const current = decodeKey(raw)
  if (!current) return null
  const previous = (env[INBOX_PREVIOUS_KEYS_ENV] ?? '')
    .split(',')
    .filter((value) => value.trim() !== '')
    .map(decodeKey)
    .filter((key): key is Buffer => key !== null)
  return InboxKeyring.fromKeys(current, previous)
}
