/**
 * BOOK-017: the deposit read with refundFailure, the failure-reason note and
 * the refunded_elsewhere move run unmocked through supabase-js and a real
 * PostgREST over the scratch database (001..098), so the column and RPC shapes
 * the repositories map are proven, not assumed (memory: fakes hid schema mismatch).
 *
 *   scripts/book-017/scratch-db.sh up && scripts/book-017/scratch-db.sh rest
 *   RUN_DB_TESTS=1 BOOK017_POSTGREST_URL=http://127.0.0.1:55517 \
 *     BOOK017_POSTGREST_JWT_SECRET=<printed by the script> PGPORT=55516 \
 *     npx vitest run src/infrastructure/supabase/__tests__/book017-refund-failure-postgrest.db.test.ts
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
import { findBookingForRestaurant } from '@/infrastructure/supabase/repositories/booking-request-repository'

const REST = process.env.BOOK017_POSTGREST_URL
const SECRET = process.env.BOOK017_POSTGREST_JWT_SECRET
const d = process.env.RUN_DB_TESTS === '1' && REST && SECRET ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '55516', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()
const asService = (sql: string) => `SET ROLE service_role; ${sql}`

const b64 = (v: object | string) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
function serviceRoleJwt(secret: string): string {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 3600 })}`
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`
}

const STAFF = '7c0f4a3e-0000-4000-8000-0000000017cc'
let server: http.Server
let rid: string
let depositId: string
let bookingId: string

d('BOOK-017: refundFailure and Refunded another way through a real PostgREST', () => {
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
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'BOOK-017 smoke', 'book017-smoke-${rid}', '+85230000000')`)
    depositId = randomUUID()
    const row = JSON.stringify({
      restaurant_id: rid, member_id: null, phone: '+85291230917', name: 'book017-smoke', party_size: 2, booking_date: '2026-12-24', booking_time: '19:00',
      notes: null, source: 'chat', campaign_id: null, token: null,
    })
    const dep = JSON.stringify({
      id: depositId, provider_code: 'stripe', account_id: null, provider_account_id: 'acct_017', amount_minor: 40000, currency: 'HKD',
      hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), link_token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
    })
    const out = JSON.parse(
      psql(asService(`SELECT public.insert_booking_request_if_room('${row}'::jsonb, NULL, NULL, NULL, 10, NULL, 'awaiting_deposit', '${dep}'::jsonb, 3)`))
    ) as { ok: boolean; row: { id: string } }
    expect(out.ok).toBe(true)
    bookingId = out.row.id
    psql(asService(`SELECT public.mark_booking_deposit_paid('${depositId}', 'pi_017', now())`))
    psql(`UPDATE booking_requests SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff' WHERE id = '${bookingId}'`)
    psql(asService(`SELECT * FROM public.begin_booking_deposit_refund('${depositId}', '${rid}', 'paid', 'staff', ARRAY['cancelled'], 'user', '${STAFF}', now())`))
    psql(asService(`SELECT public.record_booking_deposit_refund_ref('${depositId}', 1, 're_017_smoke')`))
    psql(asService(`SELECT * FROM public.finish_booking_deposit_refund('${depositId}', NULL, 'refund_failed', 're_017_smoke', 'provider')`))
  })

  afterAll(async () => {
    if (rid) psql(`DELETE FROM restaurants WHERE id = '${rid}'`)
    await new Promise<void>((resolve) => server?.close(() => resolve()))
  })

  it("refund_failed with no reason reads 'other'; the note (card_unavailable) makes the deposit and the staff list read card_unavailable", async () => {
    expect((await bookingDepositStore.findByBookingForRestaurant(rid, bookingId))?.refundFailure).toBe('other')
    await bookingDepositStore.noteRefundFailure({ depositId, refundRef: 're_017_smoke', failure: 'card_unavailable' })
    expect(psql(`SELECT failure_reason FROM booking_deposit_refund_attempts WHERE deposit_id = '${depositId}'`)).toBe('card_unavailable')
    expect(await bookingDepositStore.findByBookingForRestaurant(rid, bookingId)).toMatchObject({ status: 'refund_failed', refundFailure: 'card_unavailable' })
    const booking = await findBookingForRestaurant(bookingId, rid)
    expect(booking?.deposit).toMatchObject({ status: 'refund_failed', refundFailure: 'card_unavailable', amount: { amountMinor: 40000, currency: 'HKD' } })
  })

  it('markRefundedElsewhere moves it once (the RPC row maps with refundFailure), the second press is null, the event names the user', async () => {
    const moved = await bookingDepositStore.markRefundedElsewhere({ depositId, restaurantId: rid, actorUserId: STAFF })
    expect(moved).toMatchObject({ id: depositId, status: 'refunded_elsewhere', refundFailure: null, refundReason: 'staff' })
    expect(await bookingDepositStore.markRefundedElsewhere({ depositId, restaurantId: rid, actorUserId: STAFF })).toBeNull()
    expect(await bookingDepositStore.markRefundedElsewhere({ depositId, restaurantId: randomUUID(), actorUserId: STAFF })).toBeNull()
    expect(psql(`SELECT count(*) || '|' || min(actor_user_id::text) FROM deposit_events WHERE deposit_id = '${depositId}' AND event_type = 'refunded_elsewhere'`)).toBe(`1|${STAFF}`)
    expect((await findBookingForRestaurant(bookingId, rid))?.deposit?.status).toBe('refunded_elsewhere')
  })

  it('R1 F1/F5: finishRefund with a failure settles through the 098 one-transaction RPC; the row it returns already reads card_unavailable', async () => {
    const id = randomUUID()
    const row = JSON.stringify({
      restaurant_id: rid, member_id: null, phone: '+85291230918', name: 'book017-r1-smoke', party_size: 2, booking_date: '2026-12-24', booking_time: '19:30',
      notes: null, source: 'chat', campaign_id: null, token: null,
    })
    const dep = JSON.stringify({
      id, provider_code: 'stripe', account_id: null, provider_account_id: 'acct_017', amount_minor: 40000, currency: 'HKD',
      hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), link_token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
    })
    const out = JSON.parse(
      psql(asService(`SELECT public.insert_booking_request_if_room('${row}'::jsonb, NULL, NULL, NULL, 10, NULL, 'awaiting_deposit', '${dep}'::jsonb, 3)`))
    ) as { ok: boolean; row: { id: string } }
    expect(out.ok).toBe(true)
    psql(asService(`SELECT public.mark_booking_deposit_paid('${id}', 'pi_017_r1', now())`))
    psql(`UPDATE booking_requests SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff' WHERE id = '${out.row.id}'`)
    psql(asService(`SELECT * FROM public.begin_booking_deposit_refund('${id}', '${rid}', 'paid', 'staff', ARRAY['cancelled'], 'user', '${STAFF}', now())`))
    await bookingDepositStore.recordRefundRef({ depositId: id, attempt: 1, refundRef: 're_017_r1' })

    const done = await bookingDepositStore.finishRefund({
      depositId: id, attempt: null, outcome: 'refund_failed', refundRef: 're_017_r1', actor: 'provider', failure: 'card_unavailable',
    })
    expect(done).toMatchObject({ id, status: 'refund_failed', refundFailure: 'card_unavailable' })
    expect(psql(`SELECT provider_status || '|' || failure_reason FROM booking_deposit_refund_attempts WHERE deposit_id = '${id}'`)).toBe('failed|card_unavailable')
    expect((await findBookingForRestaurant(out.row.id, rid))?.deposit).toMatchObject({ status: 'refund_failed', refundFailure: 'card_unavailable' })
  })
})
