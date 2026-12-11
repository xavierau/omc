import type { InboxKeyring, SealedText } from '@/domain/inbox/inbox-keyring'
import { loadInboxKeyring } from '@/infrastructure/config/inbox-encryption-config'

/**
 * INBOX-001 R3 at the application boundary: seal what the inbox stores, or —
 * with no usable key — store no body at all. A missing key is warned about
 * once per process (event name only), never per message, and the text is
 * never written in plaintext.
 */
export interface InboxCipher {
  /** Null when no key is configured: the caller stores no body. */
  seal(text: string): SealedText | null
}

let warnedMissingKey = false

/** Test seam: forget that the missing-key warning was already logged. */
export function resetInboxCipherWarning(): void {
  warnedMissingKey = false
}

export function inboxCipherFrom(keyring: InboxKeyring | null): InboxCipher {
  return {
    seal(text) {
      if (keyring) return keyring.seal(text)
      if (!warnedMissingKey) {
        warnedMissingKey = true
        console.warn(JSON.stringify({ level: 'warn', event: 'inbox.encryption_key_unavailable', stored: 'metadata_only' }))
      }
      return null
    },
  }
}

/** Read per call, so a key added to the environment takes effect without a restart path that caches "missing". */
export function defaultInboxCipher(): InboxCipher {
  return inboxCipherFrom(loadInboxKeyring())
}

/** The text of a log line's error field: our own inbox errors (operation + Postgres code), else the error's name only (R10). */
export function safeErrorText(err: unknown): string {
  if (err instanceof Error) return err.message.startsWith('inbox.') ? err.message : err.name
  return 'unknown'
}
