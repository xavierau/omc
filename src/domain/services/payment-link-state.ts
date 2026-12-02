/**
 * BOOK-016 (threat R71): the OAuth `state` of a link attempt. 32 random bytes
 * (256 bits), base64url; only its SHA-256 is stored. Valid for 10 minutes,
 * once.
 */
import { createHash, randomBytes } from 'node:crypto'

export const LINK_STATE_TTL_MS = 10 * 60_000
const STATE_SHAPE = /^[A-Za-z0-9_-]{43}$/

export function mintLinkState(): string {
  return randomBytes(32).toString('base64url')
}

export function hashLinkState(state: string): string {
  return createHash('sha256').update(state, 'utf8').digest('hex')
}

/** A missing, short or odd state is never looked up. */
export function isLinkStateShape(value: string | null | undefined): value is string {
  return typeof value === 'string' && STATE_SHAPE.test(value)
}
