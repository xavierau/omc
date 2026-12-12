/**
 * INBOX-003 W1a on REAL Postgres: this tree's slot database built from
 * migrations 001..116 + 118 (scripts/inbox-slot-db.sh; 117 belongs to another
 * branch and is not in this tree). Proves migration 118 and the prune (AC-R6)
 * against the real SQL, with the Storage API replaced by an in-memory bucket
 * (the slot image has only a storage stub).
 *
 *   . ./.env.worktree && sh scripts/inbox-slot-db.sh up
 *   RUN_SLOT_DB_TESTS=1 INBOX_SLOT_PG_PORT=$((55002 + WT_SLOT * 10)) \
 *     npx vitest run src/infrastructure/supabase/repositories/__tests__/inbox-media.slot.db.test.ts
 *
 * Fake data only (+999 phones); cleanup deletes only the rows this run created.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { RUN_SLOT_DB, slotSql, slotSqlAs } from '@/test-utils/slot-pg'
import { pruneInbox, type InboxMediaPruneDeps } from '@/application/inbox/prune-inbox'
import { inboxMediaPath, type InboxMediaObjectEntry } from '@/domain/inbox/inbox-media-ports'
import { captureLog } from '@/test-utils/fake-inbox-media'

const d = RUN_SLOT_DB ? describe : describe.skip

const A = randomUUID()
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`
const svc = (q: string) => slotSqlAs('service_role', q)
const HOUR = 60 * 60 * 1000

async function inbound(kind: 'image' | 'audio' | null, type = kind ?? 'text') {
  const row = await svc(
    `SELECT message_id || '|' || duplicate FROM record_inbox_inbound('${A}', '${fakePhone()}', 'Diner', 'wamid.${randomUUID()}', now(), '${type}', NULL, NULL${kind ? `, '${kind}'` : ''})`
  )
  return row.split('|')[0]
}

async function storedMedia(daysAgo: number): Promise<string> {
  const id = await inbound('image')
  await slotSql(
    `UPDATE inbox_messages SET media_status = 'stored', media_mime = 'image/jpeg', media_bytes = 1234, media_key_id = 'k1', sent_at = now() - interval '${daysAgo} days' WHERE id = '${id}'`
  )
  return id
}

/** The Storage API as an in-memory bucket: path → creation time. */
function memoryBucket() {
  const objects = new Map<string, string>()
  const lister = {
    async listFolders(offset: number, limit: number) {
      const items = [...new Set([...objects.keys()].map((p) => p.split('/')[0]))].sort().slice(offset, offset + limit)
      return { items, listed: items.length }
    },
    async listObjects(folder: string, offset: number, limit: number) {
      const items: InboxMediaObjectEntry[] = [...objects.entries()].filter(([p]) => p.startsWith(`${folder}/`)).sort().slice(offset, offset + limit).map(([path, createdAt]) => ({ path, createdAt }))
      return { items, listed: items.length }
    },
  }
  const remove = async (paths: readonly string[]) => paths.filter((p) => objects.delete(p)).length
  return { objects, lister, remove }
}

const status = (id: string) => slotSql(`SELECT coalesce(media_status, 'null') || '|' || coalesce(media_mime, 'null') || '|' || coalesce(media_bytes::text, 'null') || '|' || coalesce(media_key_id, 'null') FROM inbox_messages WHERE id = '${id}'`)

d('migration 118 on real Postgres', () => {
  beforeAll(async () => {
    await slotSql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${A}', 'INBOX-003', 'inbox003-${A}', '+85230000000')`)
    await slotSql(`INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('${A}', 'INBOX-003 test')`)
  })

  afterAll(async () => {
    await slotSql(`DELETE FROM restaurants WHERE id = '${A}'`)
  })

  it('the inbox-media bucket is private and no storage policy mentions it (AC-R1)', async () => {
    expect(await slotSql(`SELECT public::text FROM storage.buckets WHERE id = 'inbox-media'`)).toBe('false')
    expect(await slotSql(`SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%inbox-media%'`)).toBe('0')
  })

  it('record_inbox_inbound with a media kind → pending; without → no media; a duplicate is one row', async () => {
    const id = await inbound('audio')
    expect(await status(id)).toBe('pending|null|null|null')
    expect(await status(await inbound(null))).toBe('null|null|null|null')
    const wamid = `wamid.${randomUUID()}`
    const phone = fakePhone()
    const call = `SELECT duplicate FROM record_inbox_inbound('${A}', '${phone}', NULL, '${wamid}', now(), 'image', NULL, NULL, 'image')`
    expect([await svc(call), await svc(call)]).toEqual(['f', 't'])
    expect(await slotSql(`SELECT count(*) FROM inbox_messages WHERE provider_message_id = '${wamid}'`)).toBe('1')
  })

  it('CHECKs: allow-listed mime only, family matches kind, stored needs mime+bytes+key, caps per kind', async () => {
    const id = await inbound('image')
    const bad = (set: string) => expect(slotSql(`UPDATE inbox_messages SET ${set} WHERE id = '${id}'`)).rejects.toThrow(/check/i)
    await bad(`media_status = 'stored', media_mime = 'image/svg+xml', media_bytes = 1, media_key_id = 'k'`)
    await bad(`media_status = 'stored', media_mime = 'audio/ogg', media_bytes = 1, media_key_id = 'k'`)
    await bad(`media_status = 'stored'`)
    await bad(`media_status = 'stored', media_mime = 'image/png', media_bytes = 5242881, media_key_id = 'k'`)
    await bad(`media_status = 'failed', media_mime = 'image/png', media_bytes = 10, media_key_id = 'k'`)
    await slotSql(`UPDATE inbox_messages SET media_status = 'stored', media_mime = 'image/png', media_bytes = 5242880, media_key_id = 'k' WHERE id = '${id}'`)
    expect(await status(id)).toBe('stored|image/png|5242880|k')
  })

  it('the prune reads and the list are service-role only; the list carries the last media columns', async () => {
    await expect(slotSqlAs('anon', `SELECT * FROM inbox_media_due(90, 10)`)).rejects.toThrow(/permission denied/)
    await expect(slotSqlAs('authenticated', `SELECT * FROM inbox_media_stored_ids('${A}', ARRAY[]::uuid[])`)).rejects.toThrow(/permission denied/)
    await expect(slotSqlAs('anon', `SELECT * FROM storage.objects`)).rejects.toThrow(/permission denied/)
    const id = await inbound('audio')
    const row = await svc(`SELECT last_media_kind || '|' || last_media_status FROM list_inbox_conversations('${A}', 'open', NULL, NULL, 100) WHERE last_media_kind IS NOT NULL LIMIT 1`)
    expect(row).toBe('audio|pending')
    expect(id).toBeTruthy()
  })

  it('a media status change emits a live signal', async () => {
    const id = await inbound('image')
    const conv = await slotSql(`SELECT conversation_id FROM inbox_messages WHERE id = '${id}'`)
    await slotSql(`UPDATE inbox_live_signals SET kind = 'state', changed_at = now() - interval '1 hour' WHERE conversation_id = '${conv}'`)
    await slotSql(`UPDATE inbox_messages SET media_status = 'failed' WHERE id = '${id}'`)
    expect(await slotSql(`SELECT kind FROM inbox_live_signals WHERE conversation_id = '${conv}' AND changed_at > now() - interval '1 minute'`)).toBe('status')
  })

  it('AC-R6: 91 days → object deleted, fields null, status purged; 89 days kept; orphans 25 h deleted, 23 h kept; counts-only log', async () => {
    const now = new Date()
    const old = await storedMedia(91)
    const recent = await storedMedia(89)
    const bucket = memoryBucket()
    const iso = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString()
    bucket.objects.set(inboxMediaPath(A, old), iso(91 * 24 * HOUR))
    bucket.objects.set(inboxMediaPath(A, recent), iso(89 * 24 * HOUR))
    const orphanOld = inboxMediaPath(A, randomUUID())
    const orphanYoung = inboxMediaPath(A, randomUUID())
    bucket.objects.set(orphanOld, iso(25 * HOUR))
    bucket.objects.set(orphanYoung, iso(23 * HOUR))

    const logs = captureLog()
    const deps: InboxMediaPruneDeps = {
      retention: {
        async dueForPurge(days, limit) {
          const out = await svc(`SELECT coalesce(json_agg(r), '[]') FROM inbox_media_due(${days}, ${limit}) r`)
          return (JSON.parse(out) as Array<{ restaurant_id: string; message_id: string }>).map((r) => ({ restaurantId: r.restaurant_id, messageId: r.message_id }))
        },
        async storedIds(restaurantId, ids) {
          const list = ids.map((i) => `'${i}'`).join(',')
          const out = await svc(`SELECT coalesce(string_agg(x::text, ','), '') FROM inbox_media_stored_ids('${restaurantId}', ARRAY[${list}]::uuid[]) x`)
          return new Set(out ? out.split(',') : [])
        },
      },
      objects: { remove: bucket.remove },
      lister: bucket.lister,
      now: () => now,
      log: logs.log,
    }
    const run = async (days: number, months: number) => {
      const out = JSON.parse(await svc(`SELECT row_to_json(r) FROM run_inbox_prune(${days}, ${months}) r`))
      return { bodiesPurged: out.bodies_purged, conversationsDeleted: out.conversations_deleted, waMessagesPurged: out.wa_messages_purged, mediaPurged: out.media_purged }
    }

    const report = await pruneInbox(run, deps)

    expect(bucket.objects.has(inboxMediaPath(A, old))).toBe(false)
    expect(await status(old)).toBe('purged|null|null|null')
    expect(bucket.objects.has(inboxMediaPath(A, recent))).toBe(true)
    expect(await status(recent)).toBe('stored|image/jpeg|1234|k1')
    expect(bucket.objects.has(orphanOld)).toBe(false)
    expect(bucket.objects.has(orphanYoung)).toBe(true)
    expect(report).toMatchObject({ mediaObjectsDeleted: 1, orphansDeleted: 1 })
    expect(report.mediaPurged).toBeGreaterThanOrEqual(1)

    const line = logs.lines.find((l) => l.event === 'inbox.pruned')!
    expect(Object.values(line.data).every((v) => typeof v === 'number')).toBe(true)
    expect(JSON.stringify(logs.lines)).not.toContain(A)
  })
})
