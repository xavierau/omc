import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import {
  classifyWebhookKind,
  parseKapsoWebhook,
  verifyKapsoSignature,
} from '@/infrastructure/whatsapp/webhooks'
import { createWebhookLogger } from '@/infrastructure/logging/logger'
import { tryMarkProcessed } from '@/infrastructure/supabase/idempotency'
import { PhoneNumber } from '@/domain/value-objects/phone-number'
import { routeMessage, type RouteOptions } from './handlers'
import { routeStatusEvent } from './status-handlers'
import { routeQualityEvent } from './quality-handlers'
import { routeTemplateStatusEvent } from './template-status-handlers'
import { extractPhoneNumberId, resolveRestaurant } from './resolve-tenant'
import { inboxMediaEnqueuer } from './inbox-media-enqueue'
import { ingestInboxWebhook } from '@/application/inbox/ingest-inbox-webhook'
import { ingestInboxDeps, isInboxEnabled } from '@/application/inbox/inbox-deps'
import type { LogFn } from '@/domain/ports/whatsapp-webhooks'

export async function POST(request: NextRequest) {
  const log = createWebhookLogger(crypto.randomUUID())
  try {
    const rawBody = await request.text()
    log('info', 'webhook.received', {
      method: request.method,
      contentType: request.headers.get('content-type'),
      bodySize: rawBody.length,
    })

    const sigValid = verifySignature(request, rawBody)
    log('info', 'webhook.signature', { valid: sigValid })
    if (!sigValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }

    // Malformed JSON can never become parseable — a 500 would make the
    // provider retry-storm it forever (issue #45 class). 400 = don't retry.
    let body: unknown
    try {
      body = JSON.parse(rawBody)
    } catch {
      log('warn', 'webhook.bad_json', { bodySize: rawBody.length })
      return NextResponse.json({ error: 'Malformed JSON' }, { status: 400 })
    }
    const restaurantId = await resolveRestaurant(body, log)
    if (!restaurantId) {
      log('warn', 'webhook.unknown_restaurant', { reason: 'no matching restaurant' })
      return NextResponse.json({ status: 'ignored' })
    }

    // INBOX-001 W2d (spec O7): the restaurant's inbox switch, read once per POST.
    // OFF (or a failed read): nothing below touches the inbox; the bot is develop's.
    const inboxOn = await isInboxEnabled(restaurantId, log)

    // INBOX-001 (AC-1, AC-3, R4): every inbound message and delivery status of
    // this POST into the restaurant's inbox, before any routing, so the gate in
    // routeMessage sees the stored row. Never throws; dedupes per restaurant.
    // INBOX-003 D2: a photo / voice note is handed to the media job (never
    // downloaded here); routeMessage leaves those messages to it (D4). A media
    // message whose job could not be handed off is routed here (W1a-fix1 F1).
    const ingest = inboxOn
      ? await ingestInboxWebhook(body, restaurantId, log, {
          ...ingestInboxDeps(),
          enqueueMedia: inboxMediaEnqueuer(),
          phoneNumberId: extractPhoneNumberId(body),
        })
      : null
    const mediaDeferred = new Set(ingest?.mediaMessageIds ?? [])
    const mediaFallback = ingest?.mediaFallback ?? new Map()

    const kind = classifyWebhookKind(body)
    log('info', 'webhook.kind', { kind })

    // One POST can batch entries of different fields, but classifyWebhookKind
    // returns exactly ONE kind by precedence — so a template-status change
    // riding along with statuses or messages would be dropped, and only the
    // 15-min cron would eventually notice. Dispatching it up front covers
    // every combination at once; it no-ops when the payload has none.
    await routeTemplateStatusEvent(body, restaurantId, log)

    if (kind === 'status') {
      await routeStatusEvent(body, restaurantId, log)
      log('info', 'webhook.response', { status: 200, kind })
      return NextResponse.json({ status: 'ok' })
    }

    if (kind === 'quality') {
      await routeQualityEvent(body, restaurantId, log)
      log('info', 'webhook.response', { status: 200, kind })
      return NextResponse.json({ status: 'ok' })
    }

    if (kind === 'template_status') {
      // Already dispatched above — this branch only shapes the response.
      log('info', 'webhook.response', { status: 200, kind })
      return NextResponse.json({ status: 'ok' })
    }

    if (kind === 'inbound') {
      return handleInbound(request, body, { restaurantId, inboxOn, mediaDeferred, mediaFallback }, log)
    }

    log('info', 'webhook.ignored', { reason: 'unrecognised payload' })
    return NextResponse.json({ status: 'ignored' })
  } catch (error) {
    log('error', 'webhook.error', { error: String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

async function handleInbound(
  request: NextRequest,
  body: unknown,
  tenant: { restaurantId: string; inboxOn: boolean } & Pick<RouteOptions, 'mediaDeferred' | 'mediaFallback'>,
  log: LogFn
): Promise<NextResponse> {
  const webhookHeaders = {
    'x-idempotency-key': request.headers.get('x-idempotency-key') ?? undefined,
  }
  const message = parseKapsoWebhook(body, webhookHeaders, log)
  if (!message) {
    log('info', 'webhook.ignored', { reason: 'parse returned null' })
    return NextResponse.json({ status: 'ignored' })
  }

  // Issue #45: an unroutable sender must never reach routing OR the
  // idempotency claim. Post-claim throws return 500 → provider retry storm,
  // and the burned key then drops the event forever. Validating the phone
  // here (not just non-empty) closes the whole class: '', whitespace,
  // alphanumeric ids, and out-of-range digit counts.
  if (!hasRoutableSender(message.from)) {
    log('info', 'webhook.ignored', { reason: 'unroutable sender' })
    return NextResponse.json({ status: 'ignored' })
  }

  const claim = await tryMarkProcessed(message.messageId, log)
  if (claim === 'duplicate') return NextResponse.json({ status: 'duplicate' })
  if (claim === 'error') {
    return NextResponse.json({ error: 'Idempotency claim failed' }, { status: 500 })
  }

  await routeMessage(message, tenant.restaurantId, log, { inboxOn: tenant.inboxOn, mediaDeferred: tenant.mediaDeferred, mediaFallback: tenant.mediaFallback })
  log('info', 'webhook.response', { status: 200 })
  return NextResponse.json({ status: 'ok' })
}

function hasRoutableSender(from: string): boolean {
  try {
    PhoneNumber.create(from)
    return true
  } catch {
    return false
  }
}

function verifySignature(request: NextRequest, rawBody: string): boolean {
  const secret = process.env.KAPSO_WEBHOOK_SECRET
  const signature = request.headers.get('x-webhook-signature') ?? request.headers.get('x-kapso-signature')
  const isProduction = process.env.NODE_ENV === 'production'

  if (!secret) {
    if (isProduction) {
      console.warn('KAPSO_WEBHOOK_SECRET not configured in production (demo mode)')
    }
    return true
  }

  if (!signature) {
    if (!isProduction) return true
    return false
  }

  return verifyKapsoSignature(rawBody, signature, secret)
}
