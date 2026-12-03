import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// EATS-001 R1: the Eats365 key is 256 random bits, stored only as its SHA-256
// (pos_integrations.credentials.key_sha256) and compared in constant time.

const SHA256_HEX = /^[0-9a-f]{64}$/

export function generateEats365Key(): string {
  return randomBytes(32).toString('hex')
}

export function hashEats365Key(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

/** The `Authorization` header carries the key raw or as `Bearer <key>` (spec OQ-2). */
export function keyFromAuthorization(header: string | null): string | null {
  const value = header?.trim().replace(/^Bearer(?:\s+|$)/i, '').trim()
  return value ? value : null
}

export function keyMatchesHash(key: string, storedHash: unknown): boolean {
  if (typeof storedHash !== 'string' || !SHA256_HEX.test(storedHash)) return false
  const given = Buffer.from(hashEats365Key(key), 'hex')
  return timingSafeEqual(given, Buffer.from(storedHash, 'hex'))
}
