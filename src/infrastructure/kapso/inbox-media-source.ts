/**
 * INBOX-003 D3 (threat R4, R5): Kapso's media API as the inbox media source.
 * Download is by media id only (`media.get` resolves the short-lived URL on
 * Kapso's side); no URL from a webhook payload ever reaches this file.
 *
 * Its own client: every request (metadata and the body stream) carries a
 * timeout, so a stalled download frees the worker. `download({ as:
 * 'response' })` returns the raw Response and does not check its status: the
 * caller does (download-inbox-media.ts).
 */
import { WhatsAppClient } from '@kapso/whatsapp-cloud-api'
import { baseMime } from '@/domain/inbox/inbound-media'
import type { InboxMediaSource } from '@/domain/inbox/inbox-media-ports'
import { inboxMediaKapsoBaseUrl } from '@/infrastructure/config/inbox-media-config'

export const MEDIA_REQUEST_TIMEOUT_MS = 30_000

type FetchFn = typeof fetch

function withTimeout(base: FetchFn, timeoutMs: number): FetchFn {
  return (input, init) => base(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })
}

function toSize(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN
  return Number.isSafeInteger(n) && n >= 0 ? n : null
}

export interface KapsoMediaSourceOptions {
  apiKey: string
  baseUrl?: string
  fetch?: FetchFn
  timeoutMs?: number
}

export function kapsoMediaSource(options: KapsoMediaSourceOptions): InboxMediaSource {
  const client = new WhatsAppClient({
    kapsoApiKey: options.apiKey,
    baseUrl: options.baseUrl ?? inboxMediaKapsoBaseUrl(),
    fetch: withTimeout(options.fetch ?? globalThis.fetch, options.timeoutMs ?? MEDIA_REQUEST_TIMEOUT_MS),
  })
  return {
    async info(providerMediaId, phoneNumberId) {
      const meta = await client.media.get({ mediaId: providerMediaId, phoneNumberId })
      return { fileSize: toSize(meta.fileSize), mimeType: baseMime(meta.mimeType) }
    },
    async open(providerMediaId, phoneNumberId) {
      return (await client.media.download({ mediaId: providerMediaId, phoneNumberId, as: 'response' })) as Response
    },
  }
}

/** The configured source, or null without KAPSO_API_KEY (the job then marks the media failed). */
export function defaultKapsoMediaSource(): InboxMediaSource | null {
  const apiKey = process.env.KAPSO_API_KEY
  return apiKey ? kapsoMediaSource({ apiKey }) : null
}
