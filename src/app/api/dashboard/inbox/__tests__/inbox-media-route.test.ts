// INBOX-003 AC-R1 / AC-R2: GET /api/dashboard/inbox/media/<messageId> over an
// in-memory store scoped by restaurant (as the SQL is), a sealed-object fake,
// the real keyring and the real guard (tenant-guard mocked for the session).
// Plus the migration assertion (bucket public=false) and the grep test (no
// public / signed URL anywhere in the inbox media code).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/inbox/inbox-media-read-deps', () => ({ inboxMediaReadDeps: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/inbox-switch-repository', () => ({ readInboxSwitch: vi.fn() }))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { inboxMediaReadDeps } from '@/application/inbox/inbox-media-read-deps'
import { readInboxSwitch } from '@/infrastructure/supabase/repositories/inbox-switch-repository'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import { inboxMediaPath, type ServableMedia } from '@/domain/inbox/inbox-media-ports'
import { fakeMediaObjects } from '@/test-utils/fake-inbox-media'
import { fakeJpeg, fakeOgg } from '@/test-utils/fake-media-bytes'
import { GET } from '../media/[messageId]/route'

const A = randomUUID()
const B = randomUUID()
const keyring = InboxKeyring.fromKeys(randomBytes(32))
const objects = fakeMediaObjects()
const rows = new Map<string, ServableMedia & { restaurantId: string }>()

function storedMessage(restaurantId: string, bytes: Buffer, mime: string): string {
  const id = randomUUID()
  const sealed = keyring.sealBytes(bytes)
  objects.objects.set(inboxMediaPath(restaurantId, id), Buffer.from(sealed.bytes))
  rows.set(id, { restaurantId, status: 'stored', mime, keyId: sealed.keyId })
  return id
}

function messageWithStatus(restaurantId: string, status: ServableMedia['status']): string {
  const id = randomUUID()
  rows.set(id, { restaurantId, status, mime: null, keyId: null })
  return id
}

const as = (restaurantId: string, role = 'staff') =>
  vi.mocked(getTenantContext).mockResolvedValue({ userId: randomUUID(), restaurantId, role, tenantStatus: 'active' })
const get = (id: string, query = '') =>
  GET(new NextRequest(`http://localhost/api/dashboard/inbox/media/${id}${query}`), { params: Promise.resolve({ messageId: id }) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(readInboxSwitch).mockResolvedValue(true)
  vi.mocked(inboxMediaReadDeps).mockReturnValue({
    reader: {
      findServable: vi.fn(async (restaurantId: string, id: string) => {
        const row = rows.get(id)
        return row && row.restaurantId === restaurantId ? { status: row.status, mime: row.mime, keyId: row.keyId } : null
      }),
    },
    objects: objects.store,
    keyring: () => keyring,
  })
})

describe('media route access (AC-R1)', () => {
  it('no session → 401, no bytes', async () => {
    const id = storedMessage(A, fakeJpeg(), 'image/jpeg')
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
    const res = await get(id)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorized' })
  })

  it("restaurant B's staff with A's message id → 404 (not 403)", async () => {
    const id = storedMessage(A, fakeJpeg(), 'image/jpeg')
    as(B)
    const res = await get(id)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(objects.store.get).not.toHaveBeenCalled()
  })

  it('inbox switched off → 404', async () => {
    const id = storedMessage(A, fakeJpeg(), 'image/jpeg')
    as(A)
    vi.mocked(readInboxSwitch).mockResolvedValue(false)
    expect((await get(id)).status).toBe(404)
  })

  it('a role outside admin/staff → 403; a non-uuid id → 404', async () => {
    const id = storedMessage(A, fakeJpeg(), 'image/jpeg')
    as(A, 'viewer')
    expect((await get(id)).status).toBe(403)
    as(A)
    expect((await get('../../etc/passwd')).status).toBe(404)
  })

  it("A's staff → 200 with the exact original bytes", async () => {
    const jpeg = fakeJpeg(30_000)
    const id = storedMessage(A, jpeg, 'image/jpeg')
    as(A)
    const res = await get(id)
    expect(res.status).toBe(200)
    expect(Buffer.from(await res.arrayBuffer()).equals(jpeg)).toBe(true)
  })

  it.each(['pending', 'failed', 'purged'] as const)('media %s → 404 with media_%s', async (status) => {
    const id = messageWithStatus(A, status)
    as(A)
    const res = await get(id)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: `media_${status}` })
  })
})

describe('media route headers (AC-R2)', () => {
  const headers = (res: Response) => Object.fromEntries([...res.headers.entries()].sort())

  it('inline: exactly the stored type, private no-store, nosniff, a fixed name', async () => {
    const id = storedMessage(A, fakeJpeg(), 'image/jpeg')
    as(A)
    expect(headers(await get(id))).toEqual({
      'cache-control': 'private, no-store',
      'content-disposition': 'inline; filename="photo.jpg"',
      'content-type': 'image/jpeg',
      'x-content-type-options': 'nosniff',
    })
  })

  it('?download=1: attachment, same set otherwise', async () => {
    const id = storedMessage(A, fakeOgg(), 'audio/ogg')
    as(A)
    expect(headers(await get(id, '?download=1'))).toEqual({
      'cache-control': 'private, no-store',
      'content-disposition': 'attachment; filename="voice-message.ogg"',
      'content-type': 'audio/ogg',
      'x-content-type-options': 'nosniff',
    })
  })
})

describe('bucket and URL rules (AC-R1)', () => {
  const root = join(__dirname, '../../../../../..')

  it('migration 118 creates inbox-media with public = false and no storage policy', () => {
    const sql = readFileSync(join(root, 'supabase/migrations/118_inbox_media.sql'), 'utf8')
    expect(sql).toMatch(/INSERT INTO storage\.buckets[^;]*'inbox-media', 'inbox-media', false/)
    expect(sql).toMatch(/ON CONFLICT \(id\) DO UPDATE SET public = false/)
    expect(sql).not.toMatch(/CREATE POLICY/i)
  })

  it('no getPublicUrl / createSignedUrl in the inbox media code', () => {
    const files = [
      'src/infrastructure/supabase/storage/inbox-media-store.ts',
      'src/infrastructure/supabase/repositories/inbox-media-repository.ts',
      'src/infrastructure/kapso/inbox-media-source.ts',
      'src/infrastructure/queue/inbox-media-queue.ts',
      'src/app/api/webhooks/whatsapp/inbox-media-handlers.ts',
      'src/app/api/webhooks/whatsapp/inbox-media-enqueue.ts',
      'src/app/api/webhooks/whatsapp/media-routing.ts',
      'src/app/api/cron/inbox-prune/route.ts',
    ]
    const dirs = ['src/app/api/dashboard/inbox/media', 'src/application/inbox', 'src/domain/inbox']
    const walk = (dir: string): string[] =>
      readdirSync(join(root, dir)).flatMap((name) => {
        const rel = `${dir}/${name}`
        if (name === '__tests__') return []
        return statSync(join(root, rel)).isDirectory() ? walk(rel) : [rel]
      })
    const all = [...files, ...dirs.flatMap(walk)]
    expect(all.length).toBeGreaterThan(10)
    for (const file of all) expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(/getPublicUrl|createSignedUrl/)
  })
})
