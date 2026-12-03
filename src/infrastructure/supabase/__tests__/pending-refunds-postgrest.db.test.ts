/**
 * BOOK-014 W6f F2: the stalled sweep's listing of pending refunds
 * (pending_booking_deposit_refunds, a RETURNS TABLE with a jsonb deposit row)
 * runs unmocked through supabase-js and a real PostgREST over the scratch
 * database, so the row shape the repository maps is proven, not assumed
 * (memory: fakes hid schema mismatch).
 *
 *   scripts/book-014/scratch-db.sh up && scripts/book-014/scratch-db.sh rest
 *   RUN_DB_TESTS=1 BOOK014_POSTGREST_URL=http://127.0.0.1:55497 \
 *     BOOK014_POSTGREST_JWT_SECRET=<printed by the script> PGPORT=55496 \
 *     npx vitest run src/infrastructure/supabase/__tests__/pending-refunds-postgrest.db.test.ts
 *
 * supabase-js calls `<url>/rest/v1/...`; a local proxy strips that prefix for
 * the standalone PostgREST. The key is a service_role JWT signed with the
 * scratch-only secret. Cleanup deletes only the restaurant this run created.
 */
import { execFileSync } from 'node:child_process'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { bookingDepositStore } from '@/infrastructure/supabase/repositories/booking-deposit-repository'

const REST = process.env.BOOK014_POSTGREST_URL
const SECRET = process.env.BOOK014_POSTGREST_JWT_SECRET
const d = process.env.RUN_DB_TESTS === '1' && REST && SECRET ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '55496', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()
const asService = (sql: string) => `SET ROLE service_role; ${sql}`

const b64 = (v: object | string) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
function serviceRoleJwt(secret: string): string {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 3600 })}`
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`
}

let server: http.Server
let rid: string
let depositId: string

d('W6f F2: bookingDepositStore.listPendingRefunds through a real PostgREST', () => {
  beforeAll(async () => {
    const target = new URL(REST as string)
    server = http.createServer((req, res) => {
      const path = (req.url ?? '/').replace(/^\/rest\/v1/, '')
      const upstream = http.request({ host: target.hostname, port: target.port, path, method: req.method, headers: { ...req.headers, host: target.host } }, (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers)
        up.pipe(res)
      })
      req.pipe(upstream)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    process.env.SUPABASE_SERVICE_ROLE_KEY = serviceRoleJwt(SECRET as string)

    rid = randomUUID()
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'BOOK-014 W6f', 'book014-w6f-${rid}', '+85230000000')`)
    depositId = randomUUID()
    const row = JSON.stringify({
      restaurant_id: rid, member_id: null, phone: '+85291230777', name: 'w6f-smoke', party_size: 2, booking_date: '2026-12-24', booking_time: '19:00',
      notes: null, source: 'chat', campaign_id: null, token: null,
    })
    const dep = JSON.stringify({
      id: depositId, provider_code: 'stripe', account_id: null, provider_account_id: 'acct_w6f', amount_minor: 40000, currency: 'HKD',
      hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), link_token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
    })
    const out = JSON.parse(
      psql(asService(`SELECT public.insert_booking_request_if_room('${row}'::jsonb, NULL, NULL, NULL, 10, NULL, 'awaiting_deposit', '${dep}'::jsonb, 3)`))
    ) as { ok: boolean; row: { id: string } }
    expect(out.ok).toBe(true)
    psql(asService(`SELECT public.mark_booking_deposit_paid('${depositId}', 'pi_w6f', now())`))
    psql(`UPDATE booking_requests SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff' WHERE id = '${out.row.id}'`)
    psql(asService(`SELECT * FROM public.begin_booking_deposit_refund('${depositId}', '${rid}', 'paid', 'staff', ARRAY['cancelled'], 'user', '${randomUUID()}', now())`))
    psql(asService(`SELECT public.record_booking_deposit_refund_ref('${depositId}', 1, 're_w6f_smoke')`))
    psql(`UPDATE booking_deposit_refund_attempts SET provider_status_at = now() - interval '16 minutes' WHERE deposit_id = '${depositId}'`)
  })

  afterAll(async () => {
    if (rid) psql(`DELETE FROM restaurants WHERE id = '${rid}'`)
    await new Promise<void>((resolve) => server?.close(() => resolve()))
  })

  it('maps the deposit row, the attempt and its refund id; a younger cutoff leaves it out', async () => {
    const listed = (await bookingDepositStore.listPendingRefunds(200, 15 * 60_000)).filter((p) => p.deposit.restaurantId === rid)
    expect(listed).toEqual([
      {
        deposit: expect.objectContaining({
          id: depositId, status: 'refund_pending', providerCode: 'stripe', providerAccountId: 'acct_w6f', providerPaymentRef: 'pi_w6f',
          amount: { amountMinor: 40000, currency: 'HKD' }, refundRef: 're_w6f_smoke', refundAttempts: 1, refundReason: 'staff',
        }),
        attempt: 1,
        refundRef: 're_w6f_smoke',
      },
    ])
    const notYet = (await bookingDepositStore.listPendingRefunds(200, 20 * 60_000)).filter((p) => p.deposit.restaurantId === rid)
    expect(notYet).toEqual([])
  })
})
