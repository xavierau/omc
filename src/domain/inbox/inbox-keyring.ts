import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/**
 * INBOX-001 R3: the codec for inbox message bodies (ported from ebclub EB-020).
 * AES-256-GCM, a random 96-bit IV per value, the 128-bit tag beside the
 * ciphertext, and the key id stored with every value so a rotated-out key
 * (INBOX_ENCRYPTION_PREVIOUS_KEYS) still opens what it sealed.
 *
 * Stored form: base64(iv ‖ tag ‖ ciphertext). The key id is the first 16 hex
 * characters of SHA-256(key): it names a key without revealing it. Any failure
 * to open (unknown key id, wrong key, tampered bytes) throws InboxDecryptError;
 * there is never a plaintext fallback.
 */
const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const ALGORITHM = 'aes-256-gcm'

export interface SealedText {
  readonly ciphertext: string
  readonly keyId: string
}

/** INBOX-003: a sealed media object (raw iv ‖ tag ‖ ciphertext) and the id of the key that sealed it. */
export interface SealedBytes {
  readonly bytes: Uint8Array
  readonly keyId: string
}

export class InboxDecryptError extends Error {
  constructor(reason: string) {
    super(`inbox body could not be decrypted: ${reason}`)
    this.name = 'InboxDecryptError'
  }
}

export class InboxKeyring {
  private constructor(
    private readonly currentId: string,
    private readonly keys: ReadonlyMap<string, Buffer>
  ) {}

  /** Throws when any key is not exactly 32 bytes. */
  static fromKeys(current: Uint8Array, previous: readonly Uint8Array[] = []): InboxKeyring {
    const all = [current, ...previous].map((key) => {
      if (key.length !== KEY_BYTES) throw new Error(`inbox key must be ${KEY_BYTES} bytes, got ${key.length}`)
      return Buffer.from(key)
    })
    const keys = new Map<string, Buffer>()
    for (const key of all) {
      const id = InboxKeyring.keyIdOf(key)
      if (!keys.has(id)) keys.set(id, key)
    }
    return new InboxKeyring(InboxKeyring.keyIdOf(all[0]), keys)
  }

  static keyIdOf(key: Uint8Array): string {
    return createHash('sha256').update(key).digest('hex').slice(0, 16)
  }

  get currentKeyId(): string {
    return this.currentId
  }

  seal(plaintext: string): SealedText {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(ALGORITHM, this.currentKey(), iv)
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const packed = Buffer.concat([iv, cipher.getAuthTag(), body])
    return { ciphertext: packed.toString('base64'), keyId: this.currentId }
  }

  /**
   * INBOX-003 D3: the same envelope for binary media (iv ‖ tag ‖ ciphertext as
   * raw bytes, no base64); the key id is stored beside it (media_key_id), so a
   * rotated-out key still opens what it sealed.
   */
  sealBytes(plaintext: Uint8Array): SealedBytes {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(ALGORITHM, this.currentKey(), iv)
    const body = Buffer.concat([cipher.update(plaintext), cipher.final()])
    return { bytes: Buffer.concat([iv, cipher.getAuthTag(), body]), keyId: this.currentId }
  }

  openBytes(sealed: SealedBytes): Buffer {
    const key = this.keys.get(sealed.keyId)
    if (!key) throw new InboxDecryptError('unknown key id')
    return InboxKeyring.decrypt(key, Buffer.from(sealed.bytes))
  }

  open(sealed: SealedText): string {
    const key = this.keys.get(sealed.keyId)
    if (!key) throw new InboxDecryptError('unknown key id')
    return InboxKeyring.decrypt(key, Buffer.from(sealed.ciphertext, 'base64')).toString('utf8')
  }

  private static decrypt(key: Buffer, packed: Buffer): Buffer {
    if (packed.length < IV_BYTES + TAG_BYTES) throw new InboxDecryptError('truncated value')
    try {
      const decipher = createDecipheriv(ALGORITHM, key, packed.subarray(0, IV_BYTES))
      decipher.setAuthTag(packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
      return Buffer.concat([decipher.update(packed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()])
    } catch {
      throw new InboxDecryptError('authentication failed')
    }
  }

  private currentKey(): Buffer {
    const key = this.keys.get(this.currentId)
    if (!key) throw new Error('inbox keyring has no current key')
    return key
  }
}
