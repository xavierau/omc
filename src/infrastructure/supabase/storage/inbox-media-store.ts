/**
 * INBOX-003 D3/D5/D7 (threat R1, R6, R8): the private `inbox-media` bucket
 * through the Storage API with the service role (migration 118 creates it
 * public = false, with no storage policies). Objects are sealed bytes
 * (application/octet-stream); paths are always `<restaurant_id>/<message_id>`.
 * No public or signed URL is ever minted here. Errors carry the operation and
 * the HTTP status only: never the path (R8).
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import type { InboxMediaObjectEntry, InboxMediaObjectLister, InboxMediaObjects, ListedPage } from '@/domain/inbox/inbox-media-ports'

export const INBOX_MEDIA_BUCKET = 'inbox-media'
const REMOVE_CHUNK = 100

const bucket = () => createServerSupabaseClient().storage.from(INBOX_MEDIA_BUCKET)

function storageError(operation: string, error: unknown): Error {
  const status = (error as { statusCode?: string | number; status?: number } | null)
  return new Error(`inbox.media_${operation} failed: ${status?.statusCode ?? status?.status ?? 'unknown'}`)
}

function isNotFound(error: unknown): boolean {
  const e = error as { statusCode?: string | number; status?: number; message?: string } | null
  return String(e?.statusCode ?? e?.status ?? '') === '404' || /not.?found/i.test(e?.message ?? '')
}

export const inboxMediaObjects: InboxMediaObjects = {
  async put(path, sealed) {
    const { error } = await bucket().upload(path, Buffer.from(sealed), { contentType: 'application/octet-stream', upsert: true })
    if (error) throw storageError('upload', error)
  },
  async get(path) {
    const { data, error } = await bucket().download(path)
    if (error) {
      if (isNotFound(error)) return null
      throw storageError('download', error)
    }
    return new Uint8Array(await data.arrayBuffer())
  },
  async remove(paths) {
    let removed = 0
    for (let i = 0; i < paths.length; i += REMOVE_CHUNK) {
      const { data, error } = await bucket().remove(paths.slice(i, i + REMOVE_CHUNK))
      if (error) throw storageError('remove', error)
      removed += Array.isArray(data) ? data.length : 0
    }
    return removed
  },
}

type Entry = { name: string; id: string | null; created_at?: string | null }

/** One raw Storage page; `listed` counts every entry it held, before folder entries are filtered out (F6). */
async function listPage(prefix: string, offset: number, limit: number): Promise<Entry[]> {
  const { data, error } = await bucket().list(prefix, { limit, offset, sortBy: { column: 'name', order: 'asc' } })
  if (error) throw storageError('list', error)
  return (data ?? []) as Entry[]
}

export const inboxMediaLister: InboxMediaObjectLister = {
  async listFolders(offset, limit): Promise<ListedPage<string>> {
    const raw = await listPage('', offset, limit)
    return { items: raw.filter((e) => e.id === null).map((e) => e.name), listed: raw.length }
  },
  async listObjects(folder, offset, limit): Promise<ListedPage<InboxMediaObjectEntry>> {
    const raw = await listPage(folder, offset, limit)
    const items = raw
      .filter((e) => e.id !== null)
      // No creation time: treated as brand new, so the orphan sweep keeps it.
      .map((e) => ({ path: `${folder}/${e.name}`, createdAt: e.created_at ?? new Date().toISOString() }))
    return { items, listed: raw.length }
  },
}
