/**
 * INBOX-003 W1a-fix1 on a LOCAL Supabase (real PostgREST, real Storage API,
 * migration 118 as committed):
 *   - F3: the orphan sweep's storedIds over real PostgREST. A 25 h-old object
 *     whose row is 'stored' SURVIVES; a 25 h-old object with no row is deleted.
 *   - F1: the webhook's hand-off record (sealed ref + queued marker), the
 *     stale-pending read, the routing claim and its release (F4) over PostgREST.
 *
 *   set -a; . ~/.config/inbox-003-w1a/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=56152 \
 *     npx vitest run src/infrastructure/supabase/repositories/__tests__/inbox-media.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Fake data only (+999
 * phones, random bytes). The orphan sweep is scoped to this run's own
 * restaurant folder, and cleanup deletes only what this run created.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { localSupabaseUrl } from '../../../../../scripts/eats365-crm-setup-guard'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import { inboxMediaPath } from '@/domain/inbox/inbox-media-ports'
import { pruneInbox } from '@/application/inbox/prune-inbox'
import { captureLog } from '@/test-utils/fake-inbox-media'
import { inboxMediaHandoffRows, inboxMediaRetention, inboxMediaRows, inboxMediaStaleRows } from '../inbox-media-repository'
import { inboxMediaLister, inboxMediaObjects } from '../../storage/inbox-media-store'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', 'postgres', '-d', 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()

const R = randomUUID()
const PNID = `pn-w1a-fix1-${R.slice(0, 8)}`
const keyring = InboxKeyring.fromKeys(randomBytes(32))
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`
const zeroPrune = async () => ({ bodiesPurged: 0, conversationsDeleted: 0, waMessagesPurged: 0, mediaPurged: 0 })

function mediaRow(kind: 'image' | 'audio' = 'image'): string {
  return psql(`SELECT message_id FROM record_inbox_inbound('${R}', '${fakePhone()}', 'Diner', 'wamid.${randomUUID()}', now(), '${kind}', NULL, NULL, '${kind}')`)
}

const backdateObject = (path: string, hours: number) =>
  psql(`UPDATE storage.objects SET created_at = now() - interval '${hours} hours' WHERE bucket_id = 'inbox-media' AND name = '${path}'`)

const objectExists = async (path: string) => (await inboxMediaObjects.get(path)) !== null

d('W1a-fix1 on a real Supabase (PostgREST + Storage)', { timeout: 60_000 }, () => {
  beforeAll(() => {
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id) VALUES ('${R}', 'W1a-fix1', 'w1a-fix1-${R}', '+85230000000', '${PNID}')`)
    psql(`NOTIFY pgrst, 'reload schema'`)
  })

  afterAll(async () => {
    const left = await inboxMediaLister.listObjects(R, 0, 100)
    if (left.items.length > 0) await inboxMediaObjects.remove(left.items.map((o) => o.path))
    psql(`DELETE FROM inbox_conversations WHERE restaurant_id = '${R}'; DELETE FROM restaurants WHERE id = '${R}'`)
  })

  it('F3: a 25 h-old object with a stored row survives the orphan sweep; a 25 h-old orphan is deleted', async () => {
    const live = mediaRow()
    psql(`UPDATE inbox_messages SET media_status = 'stored', media_mime = 'image/jpeg', media_bytes = 64, media_key_id = 'k1' WHERE id = '${live}'`)
    const livePath = inboxMediaPath(R, live)
    const orphanPath = inboxMediaPath(R, randomUUID())
    for (const path of [livePath, orphanPath]) {
      await inboxMediaObjects.put(path, randomBytes(64))
      backdateObject(path, 25)
    }
    expect(await inboxMediaRetention.storedIds(R, [live])).toEqual(new Set([live]))
    const scoped = { ...inboxMediaLister, listFolders: async () => ({ items: [R], listed: 1 }) }
    const report = await pruneInbox(zeroPrune, { retention: inboxMediaRetention, objects: inboxMediaObjects, lister: scoped, now: () => new Date(), log: captureLog().log })
    expect(report.orphansDeleted).toBe(1)
    expect(await objectExists(livePath)).toBe(true)
    expect(await objectExists(orphanPath)).toBe(false)
  })

  it('F1: the hand-off record keeps the ref sealed while pending; a redelivery reads the queued marker', async () => {
    const id = mediaRow()
    const ref = keyring.seal('kapso-media-REF-SENTINEL')
    await inboxMediaHandoffRows.recordHandoff(R, id, { ref, queued: true })
    expect(await inboxMediaHandoffRows.wasQueued(R, id)).toBe(true)
    expect(psql(`SELECT row_to_json(m)::text FROM inbox_messages m WHERE id = '${id}'`)).not.toContain('REF-SENTINEL')
    expect(await inboxMediaHandoffRows.wasQueued(randomUUID(), id)).toBe(false)
    expect(await inboxMediaRows.markStored(R, id, { mime: 'image/jpeg', bytes: 64, keyId: ref.keyId })).toBe(true)
    expect(psql(`SELECT (media_ref_ciphertext IS NULL AND media_ref_key_id IS NULL)::text FROM inbox_messages WHERE id = '${id}'`)).toBe('true')
  })

  it('F1 backstop: the stale read returns pending rows older than the minimum age, with the sending number and the ref', async () => {
    const stale = mediaRow('audio')
    const fresh = mediaRow()
    await inboxMediaHandoffRows.recordHandoff(R, stale, { ref: keyring.seal('kapso-stale-1'), queued: false })
    psql(`UPDATE inbox_messages SET created_at = now() - interval '11 minutes' WHERE id = '${stale}'`)
    const rows = (await inboxMediaStaleRows.listStalePending(10 * 60 * 1000, 500)).filter((r) => r.restaurantId === R)
    expect(rows.map((r) => r.messageId)).toEqual([stale])
    expect(rows[0]).toMatchObject({ kind: 'audio', phoneNumberId: PNID })
    expect(keyring.open(rows[0].ref!)).toBe('kapso-stale-1')
    expect(rows.some((r) => r.messageId === fresh)).toBe(false)
  })

  it('F1/F4: the routing claim is taken once, released, and taken again', async () => {
    const id = mediaRow()
    expect(await inboxMediaHandoffRows.claimRouting(R, id)).toBe(true)
    expect(await inboxMediaRows.claimRouting(R, id)).toBe(false)
    await inboxMediaRows.releaseRouting(R, id)
    expect(await inboxMediaRows.claimRouting(R, id)).toBe(true)
  })

  it('the shape constraint refuses a ref on a row that is not pending', () => {
    const id = mediaRow()
    expect(() => psql(`UPDATE inbox_messages SET media_status = 'failed', media_ref_ciphertext = 'x', media_ref_key_id = 'k' WHERE id = '${id}'`)).toThrow(/inbox_messages_media_shape/)
  })
})
