/**
 * EATS-002 r2 (review M1, M2): replace-key and on/off through the real routes,
 * supabase-js and PostgREST on a LOCAL Supabase. Only the tenant guard is faked.
 * A barrier after the read makes both requests read the same row before either
 * writes, so the race is forced rather than hoped for.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run 'src/app/api/dashboard/pos-integrations/[id]/eats365/__tests__/concurrency.postgrest.db.test.ts'
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Fake data only; cleanup
 * deletes only the restaurant this run created (its integrations and audit rows).
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { localSupabaseUrl } from '../../../../../../../../scripts/eats365-crm-setup-guard'

const hold = vi.hoisted(() => ({ afterRead: null as null | (() => Promise<void>) }))

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/infrastructure/supabase/repositories/pos-integration-repository', async (importActual) => {
  const actual = await importActual<typeof import('@/infrastructure/supabase/repositories/pos-integration-repository')>()
  return {
    ...actual,
    findPosIntegrationByIdForRestaurant: async (id: string, restaurantId: string) => {
      const row = await actual.findPosIntegrationByIdForRestaurant(id, restaurantId)
      if (hold.afterRead) await hold.afterRead()
      return row
    },
  }
})

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { connectEats365 } from '@/application/eats365-crm/connection'
import { authenticateEats365 } from '@/application/eats365-crm/authenticate'
import { POST as rotate } from '../rotate-key/route'
import { POST as setStatus } from '../status/route'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

const rid = randomUUID()
const actor = randomUUID()
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const rotateReq = (id: string) => new NextRequest(`http://localhost/api/dashboard/pos-integrations/${id}/eats365/rotate-key`, { method: 'POST' })
const statusReq = (id: string, status: string) =>
  new NextRequest(`http://localhost/api/dashboard/pos-integrations/${id}/eats365/status`, { method: 'POST', body: JSON.stringify({ status }) })
const auth = (sid: string, key: string) => authenticateEats365({ sid, authorization: key, ip: '203.0.113.7' })
const auditCount = (iid: string) => Number(psql(`SELECT count(*) FROM integration_settings_audit WHERE integration_id = '${iid}'`))

/** Every caller waits after its read until `n` reads have returned. */
function barrier(n: number) {
  let seen = 0
  let release = () => {}
  const all = new Promise<void>((resolve) => { release = resolve })
  return async () => {
    seen += 1
    if (seen >= n) release()
    await all
  }
}

d('EATS-002 r2: concurrent Eats365 changes on a real PostgREST', { timeout: 30_000 }, () => {
  beforeAll(() => {
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-002 r2', 'eats002-r2-${rid}', '+85230000000')`)
    vi.mocked(getTenantContext).mockResolvedValue({ userId: actor, restaurantId: rid, role: 'admin', tenantStatus: 'active' } as never)
  })

  afterEach(() => {
    hold.afterRead = null
  })

  afterAll(() => {
    psql(`DELETE FROM integration_settings_audit WHERE restaurant_id = '${rid}'; DELETE FROM pos_integrations WHERE restaurant_id = '${rid}';
          DELETE FROM restaurants WHERE id = '${rid}'`)
  })

  it('M1: two concurrent replaces -> one 200 whose key authenticates, one 409 with no key', async () => {
    const { sid, key: firstKey } = await connectEats365({ restaurantId: rid, name: 'Race', actorUserId: actor })
    const auditBefore = auditCount(sid)
    hold.afterRead = barrier(2)

    const responses = await Promise.all([rotate(rotateReq(sid), params(sid)), rotate(rotateReq(sid), params(sid))])

    expect(responses.map((r) => r.status).sort()).toEqual([200, 409])
    const [won, lost] = responses[0].status === 200 ? responses : [responses[1], responses[0]]
    const { data } = await won.json()
    expect(await lost.json()).toEqual({ error: 'conflict' })
    expect((await auth(sid, data.key)).ok).toBe(true)
    expect(await auth(sid, firstKey)).toMatchObject({ ok: false })
    expect(auditCount(sid)).toBe(auditBefore + 1)
  })

  it('M2: an integration deleted between the read and the write -> 404, no key', async () => {
    const { sid } = await connectEats365({ restaurantId: rid, name: 'Gone', actorUserId: actor })
    hold.afterRead = async () => { psql(`DELETE FROM pos_integrations WHERE id = '${sid}'`) }

    const res = await rotate(rotateReq(sid), params(sid))

    expect(res.status).toBe(404)
    expect(JSON.stringify(await res.json())).not.toMatch(/[0-9a-f]{64}/)
  })

  it('M1: two concurrent switch-offs -> one 200, one 409, one audit row', async () => {
    const { sid } = await connectEats365({ restaurantId: rid, name: 'Switch', actorUserId: actor })
    const auditBefore = auditCount(sid)
    hold.afterRead = barrier(2)

    const responses = await Promise.all([setStatus(statusReq(sid, 'inactive'), params(sid)), setStatus(statusReq(sid, 'inactive'), params(sid))])

    expect(responses.map((r) => r.status).sort()).toEqual([200, 409])
    expect(psql(`SELECT status FROM pos_integrations WHERE id = '${sid}'`)).toBe('inactive')
    expect(auditCount(sid)).toBe(auditBefore + 1)
  })
})
