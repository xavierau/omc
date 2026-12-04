import { hashEats365Key } from './key'

// EATS-002 R2: what pos_integrations.credentials holds for an eats365 row. The
// key itself is never stored; last4 and rotated-at let the dashboard show
// which key is live without re-displaying it.

export interface Eats365KeyView {
  keyLast4: string | null
  keyRotatedAt: string | null
}

export function eats365KeyCredentials(key: string, now: Date = new Date()): Record<string, string> {
  return {
    key_sha256: hashEats365Key(key),
    key_last4: key.slice(-4),
    key_rotated_at: now.toISOString(),
  }
}

export function readEats365KeyView(credentials: Record<string, unknown> | null): Eats365KeyView {
  const last4 = credentials?.key_last4
  const rotatedAt = credentials?.key_rotated_at
  return {
    keyLast4: typeof last4 === 'string' ? last4 : null,
    keyRotatedAt: typeof rotatedAt === 'string' ? rotatedAt : null,
  }
}
