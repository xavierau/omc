/**
 * INBOX-003: in-memory fakes for the media job's ports (rows, bucket, Kapso
 * source, routing port) and a capturing logger. Nothing here reaches Kapso,
 * Gemini or Supabase (S1-R16).
 */
import { vi } from 'vitest'
import type { InboxMediaJob, InboxMediaObjects, InboxMediaRow, InboxMediaRows, InboxMediaSource } from '@/domain/inbox/inbox-media-ports'
import type { InboxMediaStatus } from '@/domain/inbox/inbound-media'
import type { MediaRouting, MediaRoutingInput } from '@/domain/inbox/media-routing'
import type { SealedText } from '@/domain/inbox/inbox-keyring'
import { countingResponse } from './fake-media-bytes'

export interface FakeMediaRow extends InboxMediaRow {
  restaurantId: string
}

export function fakeMediaRows(seed: FakeMediaRow[] = []) {
  const rows = new Map(seed.map((r) => [r.id, { ...r, media: { ...r.media } }]))
  const find = (restaurantId: string, id: string) => {
    const row = rows.get(id)
    return row && row.restaurantId === restaurantId ? row : null
  }
  const setStatus = (row: FakeMediaRow, status: InboxMediaStatus, patch: Partial<FakeMediaRow['media']> = {}) => {
    row.media = { ...row.media, status, ...patch }
  }
  const store: InboxMediaRows = {
    findForJob: vi.fn(async (restaurantId, id) => {
      const row = find(restaurantId, id)
      return row ? { ...row, media: { ...row.media } } : null
    }),
    markStored: vi.fn(async (restaurantId, id, result) => {
      const row = find(restaurantId, id)
      if (!row || (row.media.status !== 'pending' && row.media.status !== 'failed')) return false
      setStatus(row, 'stored', { mime: result.mime, bytes: result.bytes })
      row.keyId = result.keyId
      return true
    }),
    markFailed: vi.fn(async (restaurantId, id) => {
      const row = find(restaurantId, id)
      if (!row || row.media.status !== 'pending') return false
      setStatus(row, 'failed')
      return true
    }),
    claimRouting: vi.fn(async (restaurantId, id) => {
      const row = find(restaurantId, id)
      if (!row || row.routed) return false
      row.routed = true
      return true
    }),
    releaseRouting: vi.fn(async (restaurantId, id) => {
      const row = find(restaurantId, id)
      if (row) row.routed = false
    }),
  }
  return { store, rows }
}

export function mediaRow(patch: Partial<FakeMediaRow> & { restaurantId: string; id: string }): FakeMediaRow {
  return {
    providerMessageId: `wamid.${patch.id}`,
    phoneE164: '+99912345678',
    caption: null as SealedText | null,
    media: { kind: 'image', status: 'pending', mime: null, bytes: null },
    keyId: null,
    routed: false,
    ...patch,
  }
}

export function fakeMediaObjects() {
  const objects = new Map<string, Uint8Array>()
  const store: InboxMediaObjects = {
    put: vi.fn(async (path, sealed) => {
      objects.set(path, Buffer.from(sealed))
    }),
    get: vi.fn(async (path) => objects.get(path) ?? null),
    remove: vi.fn(async (paths) => paths.filter((p: string) => objects.delete(p)).length),
  }
  return { store, objects }
}

export interface FakeSourceOptions {
  bytes: Uint8Array
  fileSize?: number | null
  mimeType?: string | null
  /** HTTP status of the download response, per call (last value repeats). */
  statuses?: number[]
  /** Resolve the body only after this promise (a slow download). */
  gate?: Promise<void>
}

export function fakeMediaSource(options: FakeSourceOptions) {
  const counters: Array<{ pulled: number; cancelled: boolean }> = []
  const statuses = options.statuses ?? [200]
  let calls = 0
  const source: InboxMediaSource = {
    info: vi.fn(async () => ({ fileSize: options.fileSize === undefined ? options.bytes.length : options.fileSize, mimeType: options.mimeType ?? null })),
    open: vi.fn(async () => {
      if (options.gate) await options.gate
      const status = statuses[Math.min(calls, statuses.length - 1)]
      calls += 1
      const { response, counter } = countingResponse(status === 200 ? options.bytes : new Uint8Array(0), { status })
      counters.push(counter)
      return response
    }),
  }
  return { source, counters }
}

export function fakeMediaRouting() {
  const calls: MediaRoutingInput[] = []
  const routing: MediaRouting = { route: vi.fn(async (input) => void calls.push(input)) }
  return { routing, calls }
}

export interface CapturedLog {
  level: string
  event: string
  data: Record<string, unknown>
}

export function captureLog() {
  const lines: CapturedLog[] = []
  const log = (level: 'info' | 'warn' | 'error', event: string, data: Record<string, unknown>) => void lines.push({ level, event, data })
  return { log, lines }
}

export function mediaJob(patch: Partial<InboxMediaJob> & { restaurantId: string; messageId: string }): InboxMediaJob {
  return { providerMediaId: 'kapso-media-id-SECRET-123', phoneNumberId: 'pn-test', kind: 'image', ...patch }
}
