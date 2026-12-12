import { INBOX_BODY_RETENTION_DAYS, INBOX_CONVERSATION_RETENTION_MONTHS } from '@/domain/inbox/retention-policy'
import {
  inboxMediaPath,
  type InboxMediaObjectLister,
  type InboxMediaObjects,
  type InboxMediaRetention,
  type ListedPage,
} from '@/domain/inbox/inbox-media-ports'
import type { InboxLogFn, InboxPruneResult } from '@/domain/ports/inbox'

/**
 * INBOX-001 R12 / AC-13: the daily retention sweep. The SQL function does the
 * work in one transaction; this use case owns the periods (retention-policy).
 *
 * INBOX-003 D7 (threat R6), when the media ports are given:
 *   1. before the SQL nulls anything, the storage objects of stored media past
 *      the body cutoff are deleted (Storage API, service role);
 *   2. the SQL sweep (also media fields → 'purged');
 *   3. an orphan sweep: objects under inbox-media/ with no 'stored' row, older
 *      than 24 h (an upload whose row write failed, a delete that failed in 1).
 * The log line carries counts only. A storage failure is counted and logged,
 * never stops the SQL sweep (its objects become orphans for the next run).
 */
export type RunInboxPrune = (bodyDays: number, conversationMonths: number) => Promise<InboxPruneResult>

export interface InboxMediaPruneDeps {
  retention: InboxMediaRetention
  objects: Pick<InboxMediaObjects, 'remove'>
  lister: InboxMediaObjectLister
  now: () => Date
  log: InboxLogFn
}

export interface InboxPruneReport extends InboxPruneResult {
  mediaObjectsDeleted: number
  orphansDeleted: number
}

export const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000
const DUE_PAGE = 1000
const LIST_PAGE = 100
const FOLDER_PAGE = 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * One bounded page (the rows stay 'stored' until the SQL sweep, so there is no
 * second page to ask for). Past the page, the SQL sweep still purges the rows
 * and the orphan sweep below deletes their objects in the same run (no stored
 * row, older than 24 h).
 */
async function deleteDueObjects(deps: InboxMediaPruneDeps): Promise<number> {
  const rows = await deps.retention.dueForPurge(INBOX_BODY_RETENTION_DAYS, DUE_PAGE)
  const paths = rows.map((r) => inboxMediaPath(r.restaurantId, r.messageId))
  return paths.length > 0 ? deps.objects.remove(paths) : 0
}

/** Every item of a paged Storage listing; the last page is the one whose RAW length is short (F6). */
async function listAll<T>(pageAt: (offset: number, limit: number) => Promise<ListedPage<T>>, limit: number): Promise<T[]> {
  const all: T[] = []
  for (let offset = 0; ; offset += limit) {
    const page = await pageAt(offset, limit)
    all.push(...page.items)
    if (page.listed < limit) return all
  }
}

const folderObjects = (deps: InboxMediaPruneDeps, folder: string) =>
  listAll((offset, limit) => deps.lister.listObjects(folder, offset, limit), LIST_PAGE)

async function orphansIn(deps: InboxMediaPruneDeps, folder: string): Promise<string[]> {
  const cutoff = deps.now().getTime() - ORPHAN_MIN_AGE_MS
  const old = (await folderObjects(deps, folder)).filter((o) => Date.parse(o.createdAt) < cutoff)
  if (!UUID.test(folder)) return old.map((o) => o.path)
  const named = old.map((o) => ({ path: o.path, id: o.path.slice(folder.length + 1) }))
  const ids = named.filter((o) => UUID.test(o.id)).map((o) => o.id.toLowerCase())
  const stored = await deps.retention.storedIds(folder, ids)
  return named.filter((o) => !UUID.test(o.id) || !stored.has(o.id.toLowerCase())).map((o) => o.path)
}

async function sweepOrphans(deps: InboxMediaPruneDeps): Promise<number> {
  let deleted = 0
  for (const folder of await listAll((offset, limit) => deps.lister.listFolders(offset, limit), FOLDER_PAGE)) {
    const orphans = await orphansIn(deps, folder)
    if (orphans.length > 0) deleted += await deps.objects.remove(orphans)
  }
  return deleted
}

async function counted(step: () => Promise<number>, deps: InboxMediaPruneDeps, name: string): Promise<number> {
  try {
    return await step()
  } catch (err) {
    deps.log('error', 'inbox.prune_media_failed', { step: name, error: err instanceof Error && err.message.startsWith('inbox.') ? err.message : 'unknown' })
    return 0
  }
}

export async function pruneInbox(run: RunInboxPrune, media?: InboxMediaPruneDeps): Promise<InboxPruneReport> {
  const mediaObjectsDeleted = media ? await counted(() => deleteDueObjects(media), media, 'due') : 0
  const result = await run(INBOX_BODY_RETENTION_DAYS, INBOX_CONVERSATION_RETENTION_MONTHS)
  const orphansDeleted = media ? await counted(() => sweepOrphans(media), media, 'orphans') : 0
  const report = { ...result, mediaObjectsDeleted, orphansDeleted }
  media?.log('info', 'inbox.pruned', { ...report })
  return report
}
