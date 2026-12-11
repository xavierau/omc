import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { InboxDecryptError, InboxKeyring } from '../inbox-keyring'

// INBOX-001 AC-R3 (unit): round trip, tamper → error, previous-key decrypt. Keys are random per run.
const KEY_A = randomBytes(32)
const KEY_B = randomBytes(32)

describe('InboxKeyring (R3)', () => {
  it('round-trips text, CJK and emoji included, and the ciphertext does not carry the plaintext', () => {
    const ring = InboxKeyring.fromKeys(KEY_A)
    const plaintext = '你好 SENTINEL-plaintext 👋'
    const sealed = ring.seal(plaintext)
    expect(sealed.keyId).toBe(InboxKeyring.keyIdOf(KEY_A))
    expect(sealed.ciphertext).not.toContain('SENTINEL')
    expect(Buffer.from(sealed.ciphertext, 'base64').toString('utf8')).not.toContain('SENTINEL')
    expect(ring.open(sealed)).toBe(plaintext)
  })

  it('uses a fresh IV per value', () => {
    const ring = InboxKeyring.fromKeys(KEY_A)
    expect(ring.seal('same').ciphertext).not.toBe(ring.seal('same').ciphertext)
  })

  it('a key id is a 16-hex fingerprint, not the key', () => {
    const id = InboxKeyring.keyIdOf(KEY_A)
    expect(id).toMatch(/^[0-9a-f]{16}$/)
    expect(KEY_A.toString('hex')).not.toContain(id)
  })

  it('a tampered ciphertext byte fails authentication', () => {
    const ring = InboxKeyring.fromKeys(KEY_A)
    const sealed = ring.seal('pay me')
    const bytes = Buffer.from(sealed.ciphertext, 'base64')
    bytes[bytes.length - 1] ^= 0x01
    expect(() => ring.open({ ...sealed, ciphertext: bytes.toString('base64') })).toThrow(InboxDecryptError)
  })

  it('a tampered tag fails authentication', () => {
    const ring = InboxKeyring.fromKeys(KEY_A)
    const sealed = ring.seal('pay me')
    const bytes = Buffer.from(sealed.ciphertext, 'base64')
    bytes[14] ^= 0xff
    expect(() => ring.open({ ...sealed, ciphertext: bytes.toString('base64') })).toThrow('authentication failed')
  })

  it('a truncated value is refused', () => {
    const ring = InboxKeyring.fromKeys(KEY_A)
    expect(() => ring.open({ ciphertext: Buffer.alloc(20).toString('base64'), keyId: ring.currentKeyId })).toThrow('truncated')
  })

  it('an unknown key id is refused', () => {
    const sealed = InboxKeyring.fromKeys(KEY_B).seal('x')
    expect(() => InboxKeyring.fromKeys(KEY_A).open(sealed)).toThrow('unknown key id')
  })

  it('a value relabelled with the current key id but sealed under another key fails', () => {
    const sealed = InboxKeyring.fromKeys(KEY_B).seal('x')
    expect(() => InboxKeyring.fromKeys(KEY_A).open({ ...sealed, keyId: InboxKeyring.keyIdOf(KEY_A) })).toThrow(InboxDecryptError)
  })

  it('rotation: a previous key opens what it sealed; new values use the current key', () => {
    const old = InboxKeyring.fromKeys(KEY_A).seal('old message')
    const rotated = InboxKeyring.fromKeys(KEY_B, [KEY_A])
    expect(rotated.open(old)).toBe('old message')
    expect(rotated.seal('new').keyId).toBe(InboxKeyring.keyIdOf(KEY_B))
  })

  it('refuses a key that is not 32 bytes', () => {
    expect(() => InboxKeyring.fromKeys(randomBytes(16))).toThrow('32 bytes')
    expect(() => InboxKeyring.fromKeys(KEY_A, [randomBytes(31)])).toThrow('32 bytes')
  })
})
