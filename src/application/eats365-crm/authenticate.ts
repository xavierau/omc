import { findPosIntegrationById } from '@/infrastructure/supabase/repositories/pos-integration-repository'
import { checkRateLimit } from '@/lib/rate-limit'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import { keyFromAuthorization, keyMatchesHash } from './key'

// EATS-001 R1 + R7: `Sid` selects an active `eats365` integration and the
// `Authorization` key must hash to its stored key_sha256. Every failure is the
// same 401 to the caller (the route renders one body), with no write.
//
// Rate limits (review F2, G1, H1; same shape as integration-inbound-guard.ts
// N-1 preAuthBucketKey and I-2 auth-failure bucket): the Sid is public, so no
// bucket a wrong-key caller can fill is consulted for a call whose key matches.
// Before the key check: a bucket per (Sid, client IP), so a flood throttles
// only its own IP for that Sid and bounds that IP's DB reads. After the key
// check: a failed call charges a failure-only bucket per Sid and turns 401 into
// 429 once it is full; a matching key never looks at it and spends only the
// per-Sid partner budget. No bucket is keyed on the IP alone.

export const EATS365_SID_LIMIT = 120
export const EATS365_SID_IP_LIMIT = 240
export const EATS365_AUTH_FAILURE_LIMIT = 30
const WINDOW_MS = 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface Eats365Credentials {
  sid: string | null
  authorization: string | null
  ip: string
}

export type Eats365Auth =
  | { ok: true; integration: PosIntegration }
  | { ok: false; status: 401 | 429 }

export async function authenticateEats365(input: Eats365Credentials): Promise<Eats365Auth> {
  const sid = input.sid?.trim().toLowerCase() || null
  const key = keyFromAuthorization(input.authorization)
  if (!sid || !UUID.test(sid) || !key) return { ok: false, status: 401 }
  if (!allowed(`eats365:sid-ip:${sid}:${input.ip}`, EATS365_SID_IP_LIMIT)) return { ok: false, status: 429 }

  const integration = await findPosIntegrationById(sid)
  if (!isLiveEats365(integration) || !keyMatchesHash(key, integration.credentials?.key_sha256)) {
    return { ok: false, status: allowed(`eats365:auth-fail:${sid}`, EATS365_AUTH_FAILURE_LIMIT) ? 401 : 429 }
  }
  if (!allowed(`eats365:sid:${sid}`, EATS365_SID_LIMIT)) return { ok: false, status: 429 }
  return { ok: true, integration }
}

function isLiveEats365(integration: PosIntegration | null): integration is PosIntegration {
  return integration?.provider === 'eats365' && integration.status === 'active'
}

function allowed(bucket: string, limit: number): boolean {
  return checkRateLimit(bucket, limit, WINDOW_MS).allowed
}
