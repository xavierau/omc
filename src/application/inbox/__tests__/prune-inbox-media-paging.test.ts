// INBOX-003 W1a-fix1 F6: the orphan sweep pages the bucket's folders past
// 1000 and decides when to stop from the RAW storage page (folder entries
// included), never from the filtered list, so a short filtered page does not
// end the sweep early and leave orphans behind.
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { pruneInbox, type InboxMediaPruneDeps } from '../prune-inbox'
import type { InboxMediaObjectEntry, ListedPage } from '@/domain/inbox/inbox-media-ports'
import { captureLog } from '@/test-utils/fake-inbox-media'

const NOW = new Date('2026-12-12T12:00:00Z')
const OLD = new Date(NOW.getTime() - 25 * 60 * 60 * 1000).toISOString()
const run = vi.fn(async () => ({ bodiesPurged: 0, conversationsDeleted: 0, waMessagesPurged: 0, mediaPurged: 0 }))

function page<T>(all: T[], offset: number, limit: number, keep: (t: T) => boolean = () => true): ListedPage<T> {
  const raw = all.slice(offset, offset + limit)
  return { items: raw.filter(keep), listed: raw.length }
}

function deps(folders: string[], objects: (folder: string) => Array<InboxMediaObjectEntry & { folder?: boolean }>): InboxMediaPruneDeps & { removed: string[] } {
  const removed: string[] = []
  return {
    removed,
    retention: { dueForPurge: vi.fn(async () => []), storedIds: vi.fn(async () => new Set<string>()) },
    objects: { remove: vi.fn(async (paths: readonly string[]) => (removed.push(...paths), paths.length)) },
    lister: {
      listFolders: vi.fn(async (offset: number, limit: number) => page(folders, offset, limit)),
      listObjects: vi.fn(async (folder: string, offset: number, limit: number) => {
        const p = page(objects(folder), offset, limit, (o) => !o.folder)
        return { items: p.items.map(({ path, createdAt }) => ({ path, createdAt })), listed: p.listed }
      }),
    },
    now: () => NOW,
    log: captureLog().log,
  }
}

describe('orphan sweep paging (F6)', () => {
  it('pages past 1000 folders: an orphan in folder 1500 is deleted', async () => {
    const folders = Array.from({ length: 1500 }, () => randomUUID())
    const last = folders[1499]
    const d = deps(folders, (f) => (f === last ? [{ path: `${f}/${randomUUID()}`, createdAt: OLD }] : []))
    const report = await pruneInbox(run, d)
    expect(d.lister.listFolders).toHaveBeenCalledWith(1000, 1000)
    expect(report.orphansDeleted).toBe(1)
    expect(d.removed[0].startsWith(`${last}/`)).toBe(true)
  })

  it('a page shortened by folder entries does not stop the paging: the orphan on page 2 is deleted', async () => {
    const folder = randomUUID()
    const entries = Array.from({ length: 130 }, (_, i) => ({ path: `${folder}/${randomUUID()}`, createdAt: OLD, folder: i < 5 }))
    const d = deps([folder], () => entries)
    const report = await pruneInbox(run, d)
    expect(d.lister.listObjects).toHaveBeenCalledWith(folder, 100, 100)
    expect(report.orphansDeleted).toBe(125)
  })
})
