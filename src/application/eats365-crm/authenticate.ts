import { findPosIntegrationById } from '@/infrastructure/supabase/repositories/pos-integration-repository'
import { checkRateLimit } from '@/lib/rate-limit'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import { keyFromAuthorization, keyMatchesHash } from './key'

// EATS-001 R1 + R7: `Sid` selects an active `eats365` integration and the
// `Authorization` key must hash to its stored key_sha256. Every failure is the
// same 401 to the caller (the route renders one body), with no write.

export const EATS365_SID_LIMIT = 120
export const EATS365_IP_LIMIT = 240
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
  const sid = input.sid?.trim() || null
  if (!withinRateLimit(sid, input.ip)) return { ok: false, status: 429 }
  const key = keyFromAuthorization(input.authorization)
  if (!sid || !UUID.test(sid) || !key) return { ok: false, status: 401 }

  const integration = await findPosIntegrationById(sid)
  if (!isLiveEats365(integration)) return { ok: false, status: 401 }
  if (!keyMatchesHash(key, integration.credentials?.key_sha256)) return { ok: false, status: 401 }
  return { ok: true, integration }
}

function isLiveEats365(integration: PosIntegration | null): integration is PosIntegration {
  return integration?.provider === 'eats365' && integration.status === 'active'
}

function withinRateLimit(sid: string | null, ip: string): boolean {
  const byIp = checkRateLimit(`eats365:ip:${ip}`, EATS365_IP_LIMIT, WINDOW_MS)
  const bySid = checkRateLimit(`eats365:sid:${sid ?? 'none'}`, EATS365_SID_LIMIT, WINDOW_MS)
  return byIp.allowed && bySid.allowed
}
