/**
 * INBOX-001 W2 R1: the one access path of every /api/dashboard/inbox route.
 *
 *   - getTenantContext(): signed in (else 401) with a role in the current
 *     restaurant (else 403). Platform admins without a tenant role get 403.
 *   - roles admin and staff only (an allowlist, as require-tenant-admin).
 *   - W2d (spec O7): a restaurant whose inbox is switched off (or whose switch
 *     cannot be read) has no inbox: 404 on every route.
 *   - POST: Content-Type application/json (else 415; a cross-site form cannot
 *     send it without a preflight) and a zod-validated body (else 422).
 *   - ids that are not UUIDs answer 404, as an unknown or foreign id does.
 *   - every response, errors included, is Cache-Control: no-store.
 */
import { NextResponse, type NextRequest } from 'next/server'
import type { ZodType } from 'zod'
import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { isValidUUID } from '@/infrastructure/validation/validators'
import { InboxRequestError, type InboxActor } from '@/application/inbox/staff-inbox-types'
import { safeErrorText } from '@/application/inbox/inbox-cipher'
import { isInboxEnabled } from '@/application/inbox/inbox-deps'

export const INBOX_ROLES = new Set(['admin', 'staff'])

export function inboxJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function inboxActor(): Promise<InboxActor> {
  const ctx = await getTenantContext()
  if (!INBOX_ROLES.has(ctx.role)) throw new AuthError('Forbidden', 403)
  if (!(await isInboxEnabled(ctx.restaurantId))) throw new InboxRequestError(404, 'not_found')
  return { userId: ctx.userId, restaurantId: ctx.restaurantId }
}

function errorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof AuthError) return inboxJson({ error: error.statusCode === 401 ? 'unauthorized' : 'forbidden' }, error.statusCode)
  if (error instanceof InboxRequestError) return inboxJson({ error: error.code, ...error.extra }, error.status)
  console.error(JSON.stringify({ level: 'error', event: 'inbox.route_failed', route, error: safeErrorText(error) }))
  return inboxJson({ error: 'internal_error' }, 500)
}

/** A GET: the actor, then the handler; every failure becomes the JSON answer above. */
export async function inboxGet(route: string, handler: (actor: InboxActor) => Promise<unknown>): Promise<NextResponse> {
  try {
    const actor = await inboxActor()
    return inboxJson(await handler(actor))
  } catch (error) {
    return errorResponse(error, route)
  }
}

/** INBOX-003 D5: a GET that answers bytes (the media route); failures are the same JSON answers as inboxGet. */
export async function inboxBinaryGet(route: string, handler: (actor: InboxActor) => Promise<Response>): Promise<Response> {
  try {
    return await handler(await inboxActor())
  } catch (error) {
    return errorResponse(error, route)
  }
}

export interface InboxPostResult {
  status: number
  body: unknown
}

/** A state-changing POST: actor → JSON content type (415) → body schema (422) → handler. */
export async function inboxPost<T>(
  request: NextRequest,
  route: string,
  schema: ZodType<T>,
  handler: (actor: InboxActor, body: T) => Promise<InboxPostResult>
): Promise<NextResponse> {
  try {
    const actor = await inboxActor()
    const contentType = request.headers.get('content-type') ?? ''
    if (!/^application\/json\b/i.test(contentType.trim())) return inboxJson({ error: 'unsupported_media_type' }, 415)
    const raw: unknown = await request.json().catch(() => undefined)
    const parsed = schema.safeParse(raw)
    if (!parsed.success) return inboxJson({ error: 'invalid_body' }, 422)
    const result = await handler(actor, parsed.data)
    return inboxJson(result.body, result.status)
  } catch (error) {
    return errorResponse(error, route)
  }
}

/** Path ids: a non-UUID is answered exactly like an unknown id (404). */
export function requireUuid(value: string): string {
  if (!isValidUUID(value)) throw new InboxRequestError(404, 'not_found')
  return value
}
