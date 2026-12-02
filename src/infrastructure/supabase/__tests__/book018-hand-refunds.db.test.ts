/**
 * DB INTEGRATION TESTS for migration 101 (BOOK-018; threat R67, R68, R69 on
 * the new entry point). A late payment whose refund failed on a closed card,
 * built with 097/098's own RPCs on a real Postgres (001..098 + 101), then:
 * the move closes it; a late payment that failed for another reason stays
 * refused while the sweep retries it and moves once the sweep gave up (main
 * 2026-12-02), and the sweep and the move never take the same row; another
 * restaurant changes nothing; concurrent presses write one event. The second block runs the repository's list query and the move
 * unmocked through supabase-js and a real PostgREST (memory: fakes hid schema
 * mismatch).
 *
 *   scripts/book-017/scratch-db.sh up && scripts/book-017/scratch-db.sh rest   (any copy with 101 applied)
 *   RUN_DB_TESTS=1 PGPORT=<pg port> BOOK018_POSTGREST_URL=http://127.0.0.1:<rest port> \
 *     BOOK018_POSTGREST_JWT_SECRET=<printed by the script> \
 *     npx vitest run src/infrastructure/supabase/__tests__/book018-hand-refunds.db.test.ts
 *
 * Cleanup deletes only the restaurants this run created.
 */
import { execFile, execFileSync } from 'node:child_process'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { promisify } from 'node:util'
import { describe, it, expect, afterEach, afterAll, beforeAll } from 'vitest'
import { bookingDepositStore, listHandRefundDeposits } from '@/infrastructure/supabase/repositories/booking-deposit-repository'
import { LATE_REFUND_MAX_ATTEMPTS } from '@/domain/entities/booking-deposit'

const RUN = process.env.RUN_DB_TESTS === '1'
const REST = process.env.BOOK018_POSTGREST_URL
const SECRET = process.env.BOOK018_POSTGREST_JWT_SECRET
const d = RUN ? describe : describe.skip
const dRest = RUN && REST && SECRET ? describe : describe.skip
const execFileAsync = promisify(execFile)

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '55516', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const args = (sql: string) => [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql]
const env = () => ({ ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' })
const psql = (sql: string) => execFileSync('psql', args(sql), { env: env(), encoding: 'utf8' }).trim()
const psqlAsync = async (sql: string) => (await execFileAsync('psql', args(sql), { env: env(), encoding: 'utf8' })).stdout.trim()
const asService = (sql: string) => `SET ROLE service_role; ${sql}`

const STAFF = '7c0f4a3e-0000-4000-8000-0000000018aa'
const created: string[] = []

function restaurant(): string {
  const id = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${id}', 'BOOK-018', 'book018-${id}', '+85230000000')`)
  created.push(id)
  return id
}

function cleanup() {
  for (const id of created.splice(0)) psql(`DELETE FROM restaurants WHERE id = '${id}'`)
}

/**
 * The guest pays after the hold lapsed (097 mark_booking_deposit_paid -> late, refund_pending
 * late_payment, attempt 1); the provider's read says the refund failed with `failure` (098).
 */
function lateRefundFailed(rid: string, failure: 'card_unavailable' | 'other', phone = '+85291230018', name = 'book018') {
  const row = JSON.stringify({
    restaurant_id: rid, member_id: null, phone, name, party_size: 2, booking_date: '2026-12-24', booking_time: '19:00',
    notes: null, source: 'chat', campaign_id: null, token: null,
  })
  const depositId = randomUUID()
  const dep = JSON.stringify({
    id: depositId, provider_code: 'stripe', account_id: null, provider_account_id: 'acct_018', amount_minor: 40000, currency: 'HKD',
    hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), link_token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
  })
  const out = JSON.parse(
    psql(asService(`SELECT public.insert_booking_request_if_room('${row}'::jsonb, NULL, NULL, NULL, 10, NULL, 'awaiting_deposit', '${dep}'::jsonb, 3)`))
  ) as { ok: boolean; row: { id: string } }
  expect(out.ok).toBe(true)
  psql(`UPDATE booking_deposits SET hold_expires_at = now() - interval '1 minute' WHERE id = '${depositId}'`)
  psql(asService(`SELECT count(*) FROM public.lapse_expired_booking_deposits(10, '${depositId}')`))
  const paid = JSON.parse(psql(asService(`SELECT public.mark_booking_deposit_paid('${depositId}', 'pi_${depositId.slice(0, 8)}', now())`))) as { outcome: string }
  expect(paid.outcome).toBe('late')
  const ref = `re_${depositId.slice(0, 8)}`
  psql(asService(`SELECT public.record_booking_deposit_refund_ref('${depositId}', 1, '${ref}')`))
  psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund_with_failure('${depositId}', NULL, '${ref}', 'provider', '${failure}')`))
  expect(psql(`SELECT status || '|' || refund_reason || '|' || refund_card_unavailable FROM booking_deposits WHERE id = '${depositId}'`))
    .toBe(`refund_failed|late_payment|${failure === 'card_unavailable'}`)
  expect(psql(`SELECT status FROM booking_requests WHERE id = '${out.row.id}'`)).toBe('lapsed')
  return { depositId, bookingId: out.row.id }
}

const depositStatus = (id: string) => psql(`SELECT status FROM booking_deposits WHERE id = '${id}'`)
const elsewhereEvents = (id: string) =>
  psql(`SELECT coalesce(string_agg(actor_kind || ':' || actor_user_id, ','), '') FROM deposit_events WHERE deposit_id = '${id}' AND event_type = 'refunded_elsewhere'`)
const mark = (depositId: string, rid: string) =>
  psql(asService(`SELECT coalesce(string_agg(status, ','), '') FROM public.mark_booking_deposit_refunded_elsewhere('${depositId}', '${rid}', '${STAFF}')`))


/** The sweep's claim (as the app calls it: cap LATE_REFUND_MAX_ATTEMPTS, 15 min x4 backoff), for this restaurant's rows. */
const claim = (rid: string) =>
  psql(asService(`SELECT coalesce(string_agg(id::text, ','), '') FROM public.claim_late_booking_deposit_refund_retries(50, ${LATE_REFUND_MAX_ATTEMPTS}, 900, 4) WHERE restaurant_id = '${rid}'`))

/** The sweep retries a late refund until `attempts` attempts all failed with 'other' (claim -> ref -> provider read failed). */
function sweepTo(rid: string, depositId: string, attempts: number) {
  const from = Number(psql(`SELECT refund_attempts FROM booking_deposits WHERE id = '${depositId}'`)) + 1
  for (let n = from; n <= attempts; n++) {
    psql(`UPDATE booking_deposit_refund_attempts SET created_at = now() - interval '30 days' WHERE deposit_id = '${depositId}'`)
    expect(claim(rid)).toBe(depositId)
    const ref = `re_${depositId.slice(0, 8)}_${n}`
    psql(asService(`SELECT public.record_booking_deposit_refund_ref('${depositId}', ${n}, '${ref}')`))
    psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund_with_failure('${depositId}', NULL, '${ref}', 'provider', 'other')`))
    expect(psql(`SELECT status || '|' || refund_attempts FROM booking_deposits WHERE id = '${depositId}'`)).toBe(`refund_failed|${n}`)
  }
  psql(`UPDATE booking_deposit_refund_attempts SET created_at = now() - interval '30 days' WHERE deposit_id = '${depositId}'`)
}

d('BOOK-018 migration 101 on real Postgres', () => {
  afterEach(cleanup)

  it('AC-2 / R68 / R69: a closed-card late payment moves refund_failed -> refunded_elsewhere with one event naming the staff user', () => {
    const rid = restaurant()
    const { depositId, bookingId } = lateRefundFailed(rid, 'card_unavailable')
    expect(mark(depositId, rid)).toBe('refunded_elsewhere')
    expect(depositStatus(depositId)).toBe('refunded_elsewhere')
    expect(elsewhereEvents(depositId)).toBe(`user:${STAFF}`)
    expect(psql(`SELECT status FROM booking_requests WHERE id = '${bookingId}'`)).toBe('lapsed')
  })

  it("AC-4: a late payment that failed for another reason stays refused (the sweep's)", () => {
    const rid = restaurant()
    const { depositId } = lateRefundFailed(rid, 'other')
    expect(mark(depositId, rid)).toBe('')
    expect(depositStatus(depositId)).toBe('refund_failed')
    expect(elsewhereEvents(depositId)).toBe('')
  })

  it('101 holds the same cap as the app: booking_deposit_late_refund_max_attempts() = LATE_REFUND_MAX_ATTEMPTS', () => {
    expect(psql(asService('SELECT public.booking_deposit_late_refund_max_attempts()'))).toBe(String(LATE_REFUND_MAX_ATTEMPTS))
  })

  it("AC-4 (main 2026-12-02): 'other' below the cap is refused and the sweep claims it; at the cap it moves and the sweep never claims it", () => {
    const rid = restaurant()
    const { depositId } = lateRefundFailed(rid, 'other')
    sweepTo(rid, depositId, LATE_REFUND_MAX_ATTEMPTS - 1)
    expect(mark(depositId, rid)).toBe('')
    expect(depositStatus(depositId)).toBe('refund_failed')

    sweepTo(rid, depositId, LATE_REFUND_MAX_ATTEMPTS)
    // The sweep is done with it: nothing is claimed however long it waits.
    expect(claim(rid)).toBe('')
    expect(psql(`SELECT refund_attempts FROM booking_deposits WHERE id = '${depositId}'`)).toBe(String(LATE_REFUND_MAX_ATTEMPTS))
    expect(mark(depositId, rid)).toBe('refunded_elsewhere')
    expect(elsewhereEvents(depositId)).toBe(`user:${STAFF}`)
    expect(claim(rid)).toBe('')
  })

  it('the sweep and the move never select the same row: for every attempt count, exactly one of them can take a late other-failure', () => {
    const rid = restaurant()
    for (let attempts = 1; attempts <= LATE_REFUND_MAX_ATTEMPTS + 1; attempts++) {
      const { depositId } = lateRefundFailed(rid, 'other', `+8529123${String(attempts).padStart(4, '0')}`)
      // Only the count moves (no attempt row for it), so the claim's clock is the row's updated_at: backdate it too.
      psql(`UPDATE booking_deposits SET refund_attempts = ${attempts}, updated_at = now() - interval '30 days' WHERE id = '${depositId}'`)
      psql(`UPDATE booking_deposit_refund_attempts SET created_at = now() - interval '30 days' WHERE deposit_id = '${depositId}'`)
      const sweepTakes = claim(rid) === depositId
      const moveTakes = sweepTakes ? false : mark(depositId, rid) === 'refunded_elsewhere'
      if (sweepTakes) expect(mark(depositId, rid)).toBe('') // now refund_pending: the move cannot take it either
      expect([attempts, sweepTakes, moveTakes]).toEqual([attempts, attempts < LATE_REFUND_MAX_ATTEMPTS, attempts >= LATE_REFUND_MAX_ATTEMPTS])
    }
  })

  it("R67: another restaurant's id changes nothing", () => {
    const rid = restaurant()
    const other = restaurant()
    const { depositId } = lateRefundFailed(rid, 'card_unavailable')
    expect(mark(depositId, other)).toBe('')
    expect(depositStatus(depositId)).toBe('refund_failed')
    expect(elsewhereEvents(depositId)).toBe('')
  })

  it('R68: three concurrent presses -> exactly one moves and exactly one event row', async () => {
    const rid = restaurant()
    const { depositId } = lateRefundFailed(rid, 'card_unavailable')
    const press = () => psqlAsync(asService(`SELECT count(*) FROM public.mark_booking_deposit_refunded_elsewhere('${depositId}', '${rid}', '${STAFF}')`))
    expect((await Promise.all([press(), press(), press()])).sort()).toEqual(['0', '0', '1'])
    expect(elsewhereEvents(depositId)).toBe(`user:${STAFF}`)
  })

  it('the late-refund sweep still never claims the closed-card deposit; it still claims the other one', () => {
    const rid = restaurant()
    const card = lateRefundFailed(rid, 'card_unavailable', '+85291230801')
    const other = lateRefundFailed(rid, 'other', '+85291230802')
    for (const id of [card.depositId, other.depositId]) {
      psql(`UPDATE booking_deposit_refund_attempts SET created_at = now() - interval '1 day' WHERE deposit_id = '${id}'`)
    }
    const claimed = psql(
      asService(`SELECT coalesce(string_agg(id::text, ','), '') FROM public.claim_late_booking_deposit_refund_retries(50, 5, 900, 4) WHERE restaurant_id = '${rid}'`)
    )
    expect(claimed).toBe(other.depositId)
    expect(depositStatus(card.depositId)).toBe('refund_failed')
  })

  it('the RPC grant is unchanged: anon and authenticated may not execute it', () => {
    const rid = restaurant()
    const { depositId } = lateRefundFailed(rid, 'card_unavailable')
    for (const role of ['anon', 'authenticated']) {
      let err = ''
      try {
        execFileSync('psql', args(`SET ROLE ${role}; SELECT * FROM public.mark_booking_deposit_refunded_elsewhere('${depositId}', '${rid}', '${STAFF}')`), { env: env(), encoding: 'utf8', stdio: 'pipe' })
      } catch (e) {
        err = String((e as { stderr?: string }).stderr ?? e)
      }
      expect(err).toMatch(/permission denied/)
    }
    expect(depositStatus(depositId)).toBe('refund_failed')
  })
})

const b64 = (v: object | string) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
function serviceRoleJwt(secret: string): string {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 3600 })}`
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`
}

dRest('BOOK-018: the list and the move through a real PostgREST', () => {
  let server: http.Server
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
  })
  afterAll(async () => {
    cleanup()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('AC-1 / AC-3 / AC-4: lists only this restaurant\'s closed-card late payments, with the booking fields; the move closes one', async () => {
    const rid = restaurant()
    const other = restaurant()
    const card = lateRefundFailed(rid, 'card_unavailable', '+85291230811', 'Chan Tai Man')
    lateRefundFailed(rid, 'other', '+85291230812')
    const gaveUp = lateRefundFailed(rid, 'other', '+85291230814')
    sweepTo(rid, gaveUp.depositId, LATE_REFUND_MAX_ATTEMPTS)
    lateRefundFailed(other, 'card_unavailable', '+85291230813')
    const paidAt = psql(`SELECT to_json(paid_at) #>> '{}' FROM booking_deposits WHERE id = '${card.depositId}'`)

    const list = await listHandRefundDeposits(rid)
    expect(list.map((x) => [x.depositId, x.reason])).toEqual([[card.depositId, 'card_unavailable'], [gaveUp.depositId, 'gave_up']])
    expect(list[0]).toEqual({
      depositId: card.depositId, bookingId: card.bookingId, bookingStatus: 'lapsed', name: 'Chan Tai Man', phone: '+85291230811',
      amount: { amountMinor: 40000, currency: 'HKD' }, bookingDate: '2026-12-24', bookingTime: '19:00', paidAt: expect.any(String), reason: 'card_unavailable',
    })
    expect(new Date(list[0].paidAt!).getTime()).toBe(new Date(paidAt).getTime())

    // The BOOK-017 lookup reaches the lapsed booking's deposit, and the move closes it.
    const found = await bookingDepositStore.findByBookingForRestaurant(rid, card.bookingId)
    expect(found).toMatchObject({ id: card.depositId, status: 'refund_failed', refundFailure: 'card_unavailable' })
    expect(await bookingDepositStore.findByBookingForRestaurant(other, card.bookingId)).toBeNull()
    const moved = await bookingDepositStore.markRefundedElsewhere({ depositId: card.depositId, restaurantId: rid, actorUserId: STAFF })
    expect(moved).toMatchObject({ id: card.depositId, status: 'refunded_elsewhere' })
    expect((await listHandRefundDeposits(rid)).map((x) => x.depositId)).toEqual([gaveUp.depositId])
    expect(elsewhereEvents(card.depositId)).toBe(`user:${STAFF}`)

    // A cancelled booking's late payment is listed with that status (owner ruling 2026-12-02).
    psql(`UPDATE booking_requests SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff' WHERE id = '${gaveUp.bookingId}'`)
    expect(await listHandRefundDeposits(rid)).toEqual([expect.objectContaining({ depositId: gaveUp.depositId, bookingStatus: 'cancelled', reason: 'gave_up' })])
  })
})
