import { NextRequest, NextResponse } from 'next/server'
import type { ZodType } from 'zod'
import { authenticateEats365 } from '@/application/eats365-crm/authenticate'
import { extractTrustedClientIp } from '@/application/integration-inbound-guard'
import { logEats365 } from '@/application/eats365-crm/log'
import { describeInvalidBody, knownKeysOf, mediaType, type InvalidShape } from '@/application/eats365-crm/invalid-shape'
import type { PosIntegration } from '@/domain/entities/pos-integration'

// EATS-001: shared plumbing for the seven Eats365 CRM routes. Order: rate
// limit + auth (R1 R7) -> 64 KB body cap + JSON + schema (R8) -> use case.
// A rejected request writes nothing. Logs never carry the key (R2).

export const MAX_BODY_BYTES = 64 * 1024

/** Same body for every auth failure (R1). */
export const UNAUTHORIZED_BODY = { message: 'Unauthorized' } as const
const INVALID_400 = { message: 'Invalid request' } as const
const INVALID_2005 = { message_code: 2005, error_message: 'Invalid request' } as const
/** Coupon routes: the till shows 2005's error_message, so a failure there must stay in the contract (review G9). */
const RETRY_2005 = { message_code: 2005, error_message: 'Temporarily unavailable, please retry' } as const

export interface Eats365RouteSpec<Req, Res extends { message_code: number }> {
  name: string
  schema: ZodType<Req>
  /** Coupon routes answer a bad body or an unexpected failure with message_code 2005; the others with HTTP 400 / 500. */
  invalidAs: 'http_400' | 'code_2005'
  run: (req: Req, integration: PosIntegration) => Promise<Res>
  describe?: (req: Req) => Record<string, string>
}

export function eats365Route<Req, Res extends { message_code: number }>(spec: Eats365RouteSpec<Req, Res>) {
  return async function POST(request: NextRequest): Promise<NextResponse> {
    const sid = request.headers.get('sid')
    const auth = await authenticateEats365({
      sid, authorization: request.headers.get('authorization'), ip: extractTrustedClientIp(request),
    })
    if (!auth.ok) {
      logEats365(spec.name, { sid: safeSid(sid), status: auth.status })
      const body = auth.status === 401 ? UNAUTHORIZED_BODY : { message: 'Too many requests' }
      return NextResponse.json(body, { status: auth.status })
    }
    const parsed = await readBody(request, spec.schema)
    if (!parsed.ok) {
      // r6: the body's shape, never its values; the Sid cut to 8 characters.
      logEats365(spec.name, {
        sid: auth.integration.id.slice(0, 8), status: 'invalid', reason: parsed.reason,
        ...parsed.shape, ctype: mediaType(request.headers.get('content-type')),
      })
      return spec.invalidAs === 'code_2005'
        ? NextResponse.json(INVALID_2005)
        : NextResponse.json(INVALID_400, { status: 400 })
    }
    return respond(spec, parsed.value, auth.integration)
  }
}

async function respond<Req, Res extends { message_code: number }>(
  spec: Eats365RouteSpec<Req, Res>, req: Req, integration: PosIntegration
): Promise<NextResponse> {
  try {
    const body = await spec.run(req, integration)
    logEats365(spec.name, { sid: integration.id, status: 200, code: body.message_code, ...spec.describe?.(req) })
    return NextResponse.json(body)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown'
    console.error(`[eats365] ${spec.name} sid=${integration.id} failed: ${reason}`)
    return spec.invalidAs === 'code_2005'
      ? NextResponse.json(RETRY_2005)
      : NextResponse.json({ message: 'Internal error' }, { status: 500 })
  }
}

type Parsed<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'too_large' | 'not_json'; shape?: undefined }
  | { ok: false; reason: 'schema'; shape: InvalidShape }

async function readBody<T>(request: NextRequest, schema: ZodType<T>): Promise<Parsed<T>> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return { ok: false, reason: 'too_large' }
  const raw = await request.text()
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return { ok: false, reason: 'too_large' }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'not_json' }
  }
  const result = schema.safeParse(json)
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, reason: 'schema', shape: describeInvalidBody(json, result.error, knownKeysOf(schema)) }
}

/** A caller-supplied Sid, cut to what a UUID can contain, so logs can't be forged. */
function safeSid(sid: string | null): string {
  return sid ? sid.replace(/[^0-9a-fA-F-]/g, '').slice(0, 36) || '?' : '-'
}
