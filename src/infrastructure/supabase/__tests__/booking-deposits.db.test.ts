/**
 * DB INTEGRATION TESTS for migration 097 (BOOK-014 W1; threat R55, R56, R57,
 * R58, R60). Fakes cannot show a race or a CHECK (memory: fakes hid schema
 * mismatch), so the seat hold, the per-phone cap, the lapse/paid CAS and the
 * refund/keep CAS run against a real Postgres here.
 *
 * Gated behind `RUN_DB_TESTS=1`, through `psql`, on the scratch database of
 * scripts/book-014/scratch-db.sh (every migration 001..097), never DEV or prod:
 *
 *   scripts/book-014/scratch-db.sh up
 *   RUN_DB_TESTS=1 PGPORT=55496 npx vitest run src/infrastructure/supabase/__tests__/booking-deposits.db.test.ts
 *   scripts/book-014/scratch-db.sh down
 *
 * Calls run as service_role (the only role granted EXECUTE); each test's rows
 * belong to a restaurant it creates and deletes (cleanup deletes only what
 * the run created).
 */
import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { describe, it, expect, afterEach } from 'vitest'

const RUN = process.env.RUN_DB_TESTS === '1'
const d = RUN ? describe : describe.skip
const execFileAsync = promisify(execFile)

const PG = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: process.env.PGPORT ?? '55496',
  user: process.env.PGUSER ?? 'postgres',
  password: process.env.PGPASSWORD ?? 'postgres',
  database: process.env.PGDATABASE ?? 'postgres',
}

const args = (sql: string) => ['-X', '-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', PG.database, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql]
const env = () => ({ ...process.env, PGPASSWORD: PG.password })
const psql = (sql: string) => execFileSync('psql', args(sql), { env: env(), encoding: 'utf8' }).trim()
const psqlAsync = async (sql: string) => (await execFileAsync('psql', args(sql), { env: env(), encoding: 'utf8' })).stdout.trim()
const asService = (sql: string) => `SET ROLE service_role; ${sql}`

function error(sql: string): string {
  try {
    execFileSync('psql', args(sql), { env: env(), encoding: 'utf8', stdio: 'pipe' })
    return ''
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err)
  }
}

const DAY = '2026-12-24'
const created: string[] = []

function restaurant(): string {
  const id = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${id}', 'BOOK-014 deposits', 'book014-${id}', '+85230000000')`)
  created.push(id)
  return id
}

afterEach(() => {
  for (const id of created.splice(0)) psql(`DELETE FROM restaurants WHERE id = '${id}'`)
})

type RowOpts = { phone?: string | null; party?: number; source?: string; createdBy?: string }

const row = (rid: string, name: string, opts: RowOpts = {}) =>
  JSON.stringify({
    restaurant_id: rid, member_id: null, phone: opts.phone === undefined ? '+85291234567' : opts.phone, name, party_size: opts.party ?? 4,
    booking_date: DAY, booking_time: '19:00', notes: null, source: opts.source ?? 'chat', campaign_id: null, token: null,
    ...(opts.createdBy ? { created_by: opts.createdBy } : {}),
  })

const tokenHash = () => createHash('sha256').update(randomUUID()).digest('hex')

const deposit = (rid: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: randomUUID(), provider_code: 'test', account_id: null, provider_account_id: `acct_${rid.slice(0, 8)}`,
    amount_minor: 40000, currency: 'HKD', hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    link_token_hash: tokenHash(), ...over,
  })

/** insert_booking_request_if_room as the deposit channels call it: 10 seats per slot. */
function insertAwaiting(rid: string, name: string, opts: RowOpts & { hold?: string; maxPending?: number | null } = {}) {
  const dep = deposit(rid, opts.hold ? { hold_expires_at: opts.hold } : {})
  const max = opts.maxPending === undefined ? 3 : opts.maxPending ?? 'NULL'
  const out = JSON.parse(
    psql(
      asService(
        `SELECT public.insert_booking_request_if_room('${row(rid, name, opts)}'::jsonb, '晚市', '18:00', '21:30', 10, NULL, ` +
          `'awaiting_deposit', '${dep}'::jsonb, ${max})`
      )
    )
  )
  return out as { ok: boolean; row?: { id: string; status: string }; deposit?: { id: string; status: string }; refusal?: unknown }
}

function insertPending(rid: string, name: string, opts: { phone?: string; party?: number; maxPending?: number | null } = {}) {
  const max = opts.maxPending === undefined ? 3 : opts.maxPending ?? 'NULL'
  return JSON.parse(
    psql(asService(`SELECT public.insert_booking_request_if_room('${row(rid, name, opts)}'::jsonb, '晚市', '18:00', '21:30', 10, NULL, 'pending', NULL, ${max})`))
  ) as { ok: boolean; refusal?: unknown }
}

const statusOf = (bookingId: string) => psql(`SELECT status FROM booking_requests WHERE id = '${bookingId}'`)
const depositStatus = (depositId: string) => psql(`SELECT status FROM booking_deposits WHERE id = '${depositId}'`)
const events = (depositId: string) =>
  psql(`SELECT string_agg(event_type || ':' || actor_kind, ',' ORDER BY created_at, event_type) FROM deposit_events WHERE deposit_id = '${depositId}'`)
const expire = (depositId: string) =>
  psql(`UPDATE booking_deposits SET hold_expires_at = now() - interval '1 minute' WHERE id = '${depositId}'`)
const lapse = (limit = 200, only?: string) =>
  psql(asService(`SELECT coalesce(string_agg(id::text, ','), '') FROM public.lapse_expired_booking_deposits(${limit}${only ? `, '${only}'` : ''})`))
const paid = (depositId: string, ref = 'pay_1') =>
  JSON.parse(psql(asService(`SELECT public.mark_booking_deposit_paid('${depositId}', '${ref}', now())`))) as {
    outcome: string
    deposit?: { status: string; refund_reason: string | null; refund_attempts: number }
    booking?: { status: string }
  }
const guests = (rid: string) => JSON.parse(psql(`SELECT public.booking_guest_counts('${rid}', '${DAY}', '${DAY}')`))

d('BOOK-014 migration 097 on real Postgres', () => {
  it('R55: an awaiting_deposit booking holds its seats (the last seats are refused) and its deposit row comes with it', () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'hold-A', { party: 8 })
    expect(held.ok).toBe(true)
    expect(held.row?.status).toBe('awaiting_deposit')
    expect(held.deposit?.status).toBe('awaiting')
    expect(guests(rid)).toEqual({ [DAY]: { '19:00': 8 } })
    expect(insertPending(rid, 'late-B', { phone: '+85291110000', party: 4 })).toEqual({
      ok: false, refusal: { kind: 'full', scope: 'slot', guests: 8, limit: 10 },
    })
    expect(events(held.deposit!.id)).toBe('created:system')
  })

  it('R55: a 4th awaiting/pending request for one phone is refused (pending_cap), other phones are not', () => {
    const rid = restaurant()
    const phone = '+85291230001'
    expect(insertAwaiting(rid, 'cap-1', { phone, party: 1 }).ok).toBe(true)
    expect(insertPending(rid, 'cap-2', { phone, party: 1 }).ok).toBe(true)
    expect(insertAwaiting(rid, 'cap-3', { phone, party: 1 }).ok).toBe(true)
    expect(insertAwaiting(rid, 'cap-4', { phone, party: 1 })).toEqual({ ok: false, refusal: { kind: 'pending_cap' } })
    expect(insertPending(rid, 'cap-5', { phone, party: 1 })).toEqual({ ok: false, refusal: { kind: 'pending_cap' } })
    expect(insertPending(rid, 'other', { phone: '+85291230002', party: 1 }).ok).toBe(true)
  })

  it('R55: the PAP promotion counts awaiting_deposit toward its pending cap', () => {
    const rid = restaurant()
    const phone = '+85291230003'
    for (const n of [1, 2, 3]) expect(insertAwaiting(rid, `pap-${n}`, { phone, party: 1 }).ok).toBe(true)
    psql(
      `INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, source, status, confirm_code, verify_expires_at)
       VALUES ('${rid}', '${phone}', 'pap', 1, '${DAY}', '20:00', 'agent', 'unverified', 'K7PX3M', now() + interval '30 minutes')`
    )
    const promoted = psql(asService(`SELECT count(*) FROM public.promote_agent_booking_with_room('${rid}', '${phone}', ARRAY['K7PX3M'], 'w', now(), 3, '{}'::jsonb)`))
    expect(promoted).toBe('0')
    expect(psql(asService(`SELECT count(*) FROM public.promote_agent_booking('${rid}', '${phone}', ARRAY['K7PX3M'], 'w', now(), 3)`))).toBe('0')
  })

  it('R55: the expiry RPC lapses only expired awaiting rows, frees their seats, and leaves live and paid ones', () => {
    const rid = restaurant()
    const expired = insertAwaiting(rid, 'exp-A', { phone: '+85291000001', party: 3 })
    const live = insertAwaiting(rid, 'live-B', { phone: '+85291000002', party: 2 })
    const paidOne = insertAwaiting(rid, 'paid-C', { phone: '+85291000003', party: 1 })
    expire(expired.deposit!.id)
    expect(paid(paidOne.deposit!.id).outcome).toBe('paid')
    expire(paidOne.deposit!.id)
    expect(guests(rid)).toEqual({ [DAY]: { '19:00': 6 } })

    expect(lapse()).toBe(expired.deposit!.id)
    expect(statusOf(expired.row!.id)).toBe('lapsed')
    expect(depositStatus(expired.deposit!.id)).toBe('lapsed')
    expect(statusOf(live.row!.id)).toBe('awaiting_deposit')
    expect(statusOf(paidOne.row!.id)).toBe('pending')
    expect(guests(rid)).toEqual({ [DAY]: { '19:00': 3 } })
    expect(events(expired.deposit!.id)).toBe('created:system,lapsed:cron')
    expect(lapse()).toBe('')
  })

  it('R55: the expiry RPC uses the database clock and its limit; a deposit id narrows it', () => {
    const rid = restaurant()
    const a = insertAwaiting(rid, 'lim-A', { phone: '+85291000011', party: 1 })
    const b = insertAwaiting(rid, 'lim-B', { phone: '+85291000012', party: 1 })
    expire(a.deposit!.id)
    expire(b.deposit!.id)
    expect(lapse(200, b.deposit!.id)).toBe(b.deposit!.id)
    expect(depositStatus(a.deposit!.id)).toBe('awaiting')
    expect(lapse(1)).toBe(a.deposit!.id)
  })

  it('R57: paid first, then the expiry step: the lapse changes nothing', () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'race-paid')
    const result = paid(held.deposit!.id)
    expect(result.outcome).toBe('paid')
    expect(result.booking?.status).toBe('pending')
    expire(held.deposit!.id)
    expect(lapse()).toBe('')
    expect(statusOf(held.row!.id)).toBe('pending')
    expect(depositStatus(held.deposit!.id)).toBe('paid')
    expect(events(held.deposit!.id)).toBe('created:system,paid:provider')
  })

  it('R57: lapse first, then the payment: the booking stays lapsed and the deposit goes to refund (late_payment), once', () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'race-late')
    expire(held.deposit!.id)
    expect(lapse()).toBe(held.deposit!.id)
    const late = paid(held.deposit!.id)
    expect(late.outcome).toBe('late')
    expect(late.deposit).toMatchObject({ status: 'refund_pending', refund_reason: 'late_payment', refund_attempts: 1 })
    expect(statusOf(held.row!.id)).toBe('lapsed')
    expect(paid(held.deposit!.id).outcome).toBe('duplicate')
    expect(events(held.deposit!.id)).toBe('created:system,lapsed:cron,late_payment:provider,refund_requested:system')
  })

  it('R57: a payment holding the deposit row lock makes a concurrent expiry step skip it (the loser changes nothing)', async () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'race-lock')
    expire(held.deposit!.id)
    const holder = psqlAsync(
      `BEGIN; SET ROLE service_role; SELECT public.mark_booking_deposit_paid('${held.deposit!.id}', 'pay_lock', now()); SELECT pg_sleep(1.5); COMMIT;`
    )
    await new Promise((r) => setTimeout(r, 400))
    const lapsedWhileHeld = await psqlAsync(asService(`SELECT count(*) FROM public.lapse_expired_booking_deposits(200)`))
    const first = await holder
    console.log(`[R57 race] paid=${first.replace(/\n/g, ' ').slice(0, 60)} | lapsed while held=${lapsedWhileHeld}`)
    expect(lapsedWhileHeld).toBe('0')
    expect(statusOf(held.row!.id)).toBe('pending')
    expect(depositStatus(held.deposit!.id)).toBe('paid')
  })

  it('R57: 10 concurrent paid + lapse calls on one expired hold end in exactly one consistent state', async () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'race-fuzz')
    expire(held.deposit!.id)
    const calls = Array.from({ length: 10 }, (_, i) =>
      psqlAsync(
        asService(
          i % 2 === 0
            ? `SELECT public.mark_booking_deposit_paid('${held.deposit!.id}', 'pay_fuzz', now()) ->> 'outcome'`
            : `SELECT count(*) FROM public.lapse_expired_booking_deposits(200)`
        )
      )
    )
    const results = await Promise.all(calls)
    const booking = statusOf(held.row!.id)
    const dep = depositStatus(held.deposit!.id)
    console.log(`[R57 fuzz] ${results.join(' ')} -> booking ${booking}, deposit ${dep}`)
    expect([`pending/paid`, `lapsed/refund_pending`]).toContain(`${booking}/${dep}`)
    expect(results.filter((r) => r === 'paid' || r === 'late')).toHaveLength(1)
  })

  it('staff-created awaiting booking becomes confirmed on payment, decided by its creator', () => {
    const rid = restaurant()
    const staff = randomUUID()
    const held = insertAwaiting(rid, 'staff-hold')
    psql(`UPDATE booking_requests SET source = 'staff', created_by = '${staff}' WHERE id = '${held.row!.id}'`)
    expect(paid(held.deposit!.id).booking?.status).toBe('confirmed')
    expect(psql(`SELECT decided_by || ',' || (decided_at IS NOT NULL) FROM booking_requests WHERE id = '${held.row!.id}'`)).toBe(`${staff},true`)
  })

  it('review finding 6: a staff deposit booking records created_by through insert_booking_request_if_room, and payment decides by it', () => {
    const rid = restaurant()
    const staff = randomUUID()
    const held = insertAwaiting(rid, 'staff-made', { source: 'staff', createdBy: staff })
    expect(held.ok).toBe(true)
    expect(psql(`SELECT created_by FROM booking_requests WHERE id = '${held.row!.id}'`)).toBe(staff)
    expect(paid(held.deposit!.id).booking?.status).toBe('confirmed')
    expect(psql(`SELECT decided_by FROM booking_requests WHERE id = '${held.row!.id}'`)).toBe(staff)
  })

  it('096 + 097: a staff deposit booking with no phone is never capped and never messaged; a diner row still needs a phone', () => {
    const rid = restaurant()
    const staff = randomUUID()
    for (const n of [1, 2, 3, 4]) {
      const held = insertAwaiting(rid, `walk-in-${n}`, { phone: null, source: 'staff', createdBy: staff, party: 1, maxPending: 3 })
      expect(held.ok, `walk-in ${n}`).toBe(true)
      expect(psql(`SELECT coalesce(phone, '-') || ',' || notify_diner FROM booking_requests WHERE id = '${held.row!.id}'`)).toBe('-,false')
    }
    expect(error(asService(
      `SELECT public.insert_booking_request_if_room('${row(rid, 'diner-no-phone', { phone: null })}'::jsonb, '晚市', '18:00', '21:30', 10, NULL, 'awaiting_deposit', '${deposit(rid)}'::jsonb, 3)`
    ))).toContain('booking_requests_phone_staff_only')
  })

  it('R54: abandon lapses the booking and its hold at once (seats freed), event session_failed', () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'abandon', { party: 6 })
    expect(psql(asService(`SELECT count(*) FROM public.abandon_booking_deposit('${held.deposit!.id}')`))).toBe('1')
    expect(statusOf(held.row!.id)).toBe('lapsed')
    expect(guests(rid)).toEqual({})
    expect(events(held.deposit!.id)).toBe('created:system,session_failed:system')
  })

  it('session attach stores the id once, with its event', () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'attach')
    const attach = (id: string) =>
      psql(asService(`SELECT count(*) FROM public.booking_deposit_attach_session('${held.deposit!.id}', '${id}', 'https://pay.test.invalid/s/${id}')`))
    expect(attach('cs_1')).toBe('1')
    expect(attach('cs_2')).toBe('0')
    expect(psql(`SELECT provider_session_id FROM booking_deposits WHERE id = '${held.deposit!.id}'`)).toBe('cs_1')
    expect(events(held.deposit!.id)).toBe('created:system,session_created:system')
  })

  describe('R56 / R58 refund and keep CAS', () => {
    const begin = (dep: string, rid: string, from = 'paid', statuses = "ARRAY['declined','cancelled','no_show']", actor = randomUUID()) =>
      psql(
        asService(
          `SELECT coalesce(string_agg(refund_attempts::text, ','), '') FROM public.begin_booking_deposit_refund('${dep}', '${rid}', '${from}', 'staff', ${statuses}, 'user', '${actor}', now())`
        )
      )
    const finish = (dep: string, attempt: number | null, outcome: string, ref: string | null) =>
      psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', ${attempt ?? 'NULL'}, '${outcome}', ${ref ? `'${ref}'` : 'NULL'}, 'provider')`))
    const keep = (dep: string, rid: string) =>
      psql(asService(`SELECT count(*) FROM public.keep_booking_deposit('${dep}', '${rid}', ARRAY['cancelled','no_show'], '${randomUUID()}', now())`))
    const cancel = (bookingId: string) =>
      psql(`UPDATE booking_requests SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff' WHERE id = '${bookingId}'`)

    function paidCancelled(rid: string, name: string) {
      const held = insertAwaiting(rid, name, { phone: `+8529${Math.floor(1e7 + Math.random() * 8e7)}`, party: 1 })
      paid(held.deposit!.id)
      psql(`UPDATE booking_requests SET status = 'confirmed', decided_at = now() WHERE id = '${held.row!.id}'`)
      cancel(held.row!.id)
      return held
    }

    it('two concurrent Refund calls: exactly one wins (attempt 1)', async () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'refund-race')
      const sql = asService(
        `SELECT count(*) FROM public.begin_booking_deposit_refund('${held.deposit!.id}', '${rid}', 'paid', 'staff', ARRAY['cancelled'], 'user', '${randomUUID()}', now())`
      )
      const results = await Promise.all([psqlAsync(sql), psqlAsync(sql), psqlAsync(sql)])
      expect(results.sort()).toEqual(['0', '0', '1'])
      expect(psql(`SELECT status || ',' || refund_attempts FROM booking_deposits WHERE id = '${held.deposit!.id}'`)).toBe('refund_pending,1')
    })

    it('Refund after Keep and Keep after Refund change nothing; a foreign restaurant changes nothing', () => {
      const rid = restaurant()
      const other = restaurant()
      const kept = paidCancelled(rid, 'kept')
      expect(begin(kept.deposit!.id, other)).toBe('')
      expect(keep(kept.deposit!.id, other)).toBe('0')
      expect(keep(kept.deposit!.id, rid)).toBe('1')
      expect(begin(kept.deposit!.id, rid)).toBe('')
      expect(depositStatus(kept.deposit!.id)).toBe('kept')

      const refunded = paidCancelled(rid, 'refunded')
      expect(begin(refunded.deposit!.id, rid)).toBe('1')
      expect(keep(refunded.deposit!.id, rid)).toBe('0')
    })

    it('a paid deposit on a still-pending booking cannot be refunded or kept by staff', () => {
      const rid = restaurant()
      const held = insertAwaiting(rid, 'still-pending')
      paid(held.deposit!.id)
      expect(begin(held.deposit!.id, rid)).toBe('')
      expect(keep(held.deposit!.id, rid)).toBe('0')
    })

    it('refund_pending -> refund_failed -> Retry (attempt 2) -> refunded; a stale refund id from attempt 1 changes nothing', () => {
      const rid = restaurant()
      const actor = randomUUID()
      const held = paidCancelled(rid, 'retry')
      expect(begin(held.deposit!.id, rid, 'paid', "ARRAY['cancelled']", actor)).toBe('1')
      expect(finish(held.deposit!.id, 1, 'refund_failed', 're_1')).toBe('1')
      expect(begin(held.deposit!.id, rid, 'refund_failed')).toBe('2')
      psql(asService(`SELECT public.record_booking_deposit_refund_ref('${held.deposit!.id}', 2, 're_2')`))
      expect(finish(held.deposit!.id, null, 'refund_failed', 're_1')).toBe('0')
      expect(finish(held.deposit!.id, 1, 'refunded', null)).toBe('0')
      expect(finish(held.deposit!.id, null, 'refunded', 're_2')).toBe('1')
      expect(depositStatus(held.deposit!.id)).toBe('refunded')
      expect(psql(`SELECT refund_reason || ',' || decided_by FROM booking_deposits WHERE id = '${held.deposit!.id}'`)).toBe(`staff,${actor}`)
      expect(events(held.deposit!.id)).toBe(
        'created:system,paid:provider,refund_requested:user,refund_failed:provider,refund_requested:user,refund_succeeded:provider'
      )
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${held.deposit!.id}' AND event_type = 'refund_requested' AND actor_user_id = '${actor}'`)).toBe('1')
    })

    const record = (dep: string, attempt: number, ref: string) =>
      psql(asService(`SELECT public.record_booking_deposit_refund_ref('${dep}', ${attempt}, '${ref}')`))
    const attempts = (dep: string) =>
      psql(`SELECT coalesce(string_agg(attempt || '=' || coalesce(refund_ref, '-'), ',' ORDER BY attempt), '') FROM booking_deposit_refund_attempts WHERE deposit_id = '${dep}'`)
    const state = (dep: string) => psql(`SELECT status || ',' || refund_attempts || ',' || coalesce(refund_ref, '-') FROM booking_deposits WHERE id = '${dep}'`)

    it('finding 2: attempt 1 re_1 failed, Retry -> attempt 2 with no id yet; a delayed failed/canceled for re_1 changes nothing; attempt 2 settles', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'attempt-match')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(dep, 1, 're_1')
      expect(finish(dep, 1, 'refund_failed', 're_1')).toBe('1')
      expect(begin(dep, rid, 'refund_failed')).toBe('2')
      expect(state(dep)).toBe('refund_pending,2,-')
      expect(attempts(dep)).toBe('1=re_1,2=-')

      expect(finish(dep, null, 'refund_failed', 're_1')).toBe('0')
      expect(finish(dep, null, 'refunded', 're_unknown')).toBe('0')
      expect(finish(dep, null, 'refund_failed', null)).toBe('0')
      expect(state(dep)).toBe('refund_pending,2,-')

      record(dep, 2, 're_2')
      expect(state(dep)).toBe('refund_pending,2,re_2')
      expect(finish(dep, null, 'refunded', 're_2')).toBe('1')
      expect(state(dep)).toBe('refunded,2,re_2')
      expect(attempts(dep)).toBe('1=re_1,2=re_2')
    })

    // Replaced in W6d (ruling r3 point 3): attempt 2 in flight while an older attempt's id succeeds is unreachable under r2.
    // The r2 equivalent: attempt 1 failed in the app (no id), the provider has re_1 pending; Retry (attempt 2) adopts it
    // instead of a new refund; it succeeds -> refunded, and no Retry can start after it.
    it('finding 2 (r2): Retry adopts the provider refund re_1 that is still pending; it succeeds -> refunded, and no Retry can start after it', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'older-success')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', 1, 'refund_failed', NULL, 'system')`))).toBe('1')
      expect(begin(dep, rid, 'refund_failed')).toBe('2')
      expect(adopt(dep, 2, [['re_1', 'pending']])).toBe('refund_pending,2,re_1')
      expect(finish(dep, null, 'refunded', 're_1')).toBe('1')
      expect(state(dep)).toBe('refunded,2,re_1')
      expect(finish(dep, 2, 'refunded', 're_2')).toBe('0')
      expect(finish(dep, null, 'refund_failed', 're_2')).toBe('0')
      expect(begin(dep, rid, 'refund_failed')).toBe('')
      expect(depositStatus(dep)).toBe('refunded')
    })

    it('finding 2: ids are noted once per attempt and once per deposit; an unclaimed attempt is never created; W6-fix F1: "fully refunded" with no id settles nothing', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'note-once')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(dep, 1, 're_1')
      record(dep, 1, 're_other')
      record(dep, 3, 're_3')
      expect(attempts(dep)).toBe('1=re_1')
      expect(state(dep)).toBe('refund_pending,1,re_1')
      expect(finish(dep, 1, 'refund_failed', 're_1')).toBe('1')
      // W6-fix F1 (ruling): a payment-level "refunded" (Stripe charge.refunded) never settles one of our attempts.
      expect(finish(dep, null, 'refunded', null)).toBe('0')
      expect(depositStatus(dep)).toBe('refund_failed')
    })

    it('W6-fix F1: a pending refund is not settled by "fully refunded" with no id; the later failure for its id still lands', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'f1-pending')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(dep, 1, 're_p')
      expect(finish(dep, null, 'refunded', null)).toBe('0')
      expect(state(dep)).toBe('refund_pending,1,re_p')
      expect(finish(dep, null, 'refund_failed', 're_p')).toBe('1')
      expect(depositStatus(dep)).toBe('refund_failed')
    })

    const attemptOf = (dep: string, ref: string) =>
      psql(asService(`SELECT coalesce(public.booking_deposit_refund_attempt_of('${dep}', '${ref}')::text, 'null')`))

    it('W6-fix F4: booking_deposit_refund_attempt_of names the attempt a refund id was recorded for, NULL before it is', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'f4-attempt')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(attemptOf(dep, 're_early')).toBe('null')
      record(dep, 1, 're_early')
      expect(attemptOf(dep, 're_early')).toBe('1')
      expect(attemptOf(dep, 're_other')).toBe('null')
    })

    const settleProvider = (dep: string) => psql(asService(`SELECT count(*) FROM public.settle_provider_refunded_booking_deposit('${dep}')`))

    it('W6-fix F7: a paid deposit refunded in the dashboard -> refunded (provider_dashboard, actor provider) once; Keep then changes nothing', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'f7-dashboard')
      const dep = held.deposit!.id
      expect(settleProvider(dep)).toBe('1')
      expect(psql(`SELECT status || ',' || refund_reason || ',' || refund_attempts FROM booking_deposits WHERE id = '${dep}'`)).toBe('refunded,provider_dashboard,0')
      expect(events(dep)).toBe('created:system,paid:provider,refund_succeeded:provider')
      expect(settleProvider(dep)).toBe('0')
      expect(keep(dep, rid)).toBe('0')
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('')
      expect(depositStatus(dep)).toBe('refunded')
    })

    it('W6-fix F7: anything but a paid deposit with no attempt of ours is left alone (refund_pending, refund_failed, kept, awaiting)', () => {
      const rid = restaurant()
      const pending = paidCancelled(rid, 'f7-pending')
      expect(begin(pending.deposit!.id, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(settleProvider(pending.deposit!.id)).toBe('0')
      expect(finish(pending.deposit!.id, 1, 'refund_failed', 're_f7')).toBe('1')
      expect(settleProvider(pending.deposit!.id)).toBe('0')
      expect(depositStatus(pending.deposit!.id)).toBe('refund_failed')
      const kept = paidCancelled(rid, 'f7-kept')
      expect(keep(kept.deposit!.id, rid)).toBe('1')
      expect(settleProvider(kept.deposit!.id)).toBe('0')
      const awaiting = insertAwaiting(rid, 'f7-awaiting', { phone: '+85291230077' })
      expect(settleProvider(awaiting.deposit!.id)).toBe('0')
    })

    it('W6-fix F7: the refund_reason CHECK takes provider_dashboard and still refuses anything else', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'f7-check')
      expect(error(`UPDATE booking_deposits SET refund_reason = 'provider_dashboard' WHERE id = '${held.deposit!.id}'`)).toBe('')
      expect(error(`UPDATE booking_deposits SET refund_reason = 'bogus' WHERE id = '${held.deposit!.id}'`)).toContain('booking_deposits_refund_reason_check')
    })

    const claimLate = (rid: string) =>
      psql(
        asService(
          `SELECT coalesce(string_agg(id::text || '#' || refund_attempts, ','), '') FROM public.claim_late_booking_deposit_refund_retries(50, 5, 900, 4) WHERE restaurant_id = '${rid}'`
        )
      )
    const claimedAgo = (dep: string, minutes: number) =>
      psql(
        `UPDATE booking_deposit_refund_attempts a SET created_at = now() - make_interval(mins => ${minutes})
           FROM booking_deposits d WHERE d.id = '${dep}' AND a.deposit_id = d.id AND a.attempt = d.refund_attempts`
      )

    function lateFailed(rid: string, phone: string) {
      const late = insertAwaiting(rid, 'late-failed', { phone })
      expire(late.deposit!.id)
      lapse(200, late.deposit!.id)
      expect(paid(late.deposit!.id).outcome).toBe('late')
      expect(finish(late.deposit!.id, 1, 'refund_failed', null)).toBe('1')
      return late.deposit!.id
    }

    it('W6-fix F2: a late refund_failed is claimed as a new attempt after 15 min x4^(n-1), actor cron, and never past 5 attempts', () => {
      const rid = restaurant()
      const dep = lateFailed(rid, '+85291230101')
      expect(state(dep)).toBe('refund_failed,1,-')
      claimedAgo(dep, 14)
      expect(claimLate(rid)).toBe('')
      const waits = [15, 60, 240, 960]
      for (let i = 0; i < waits.length; i++) {
        const attempt = i + 2
        claimedAgo(dep, waits[i] - 1)
        expect(claimLate(rid), `attempt ${attempt} early`).toBe('')
        claimedAgo(dep, waits[i])
        expect(claimLate(rid)).toBe(`${dep}#${attempt}`)
        expect(state(dep)).toBe(`refund_pending,${attempt},-`)
        expect(finish(dep, attempt, 'refund_failed', null)).toBe('1')
      }
      expect(state(dep)).toBe('refund_failed,5,-')
      claimedAgo(dep, 100_000)
      expect(claimLate(rid)).toBe('')
      expect(attempts(dep)).toBe('1=-,2=-,3=-,4=-,5=-')
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${dep}' AND event_type = 'refund_requested' AND actor_kind = 'cron'`)).toBe('4')
    })

    it('W6-fix F2: staff-path refund_failed is never claimed; two concurrent sweeps claim a late row once', async () => {
      const rid = restaurant()
      const staff = paidCancelled(rid, 'f2-staff')
      expect(begin(staff.deposit!.id, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(finish(staff.deposit!.id, 1, 'refund_failed', null)).toBe('1')
      claimedAgo(staff.deposit!.id, 100_000)
      const dep = lateFailed(rid, '+85291230102')
      claimedAgo(dep, 16)
      const sql = asService(`SELECT count(*) FROM public.claim_late_booking_deposit_refund_retries(50, 5, 900, 4) WHERE restaurant_id = '${rid}'`)
      const results = await Promise.all([psqlAsync(sql), psqlAsync(sql), psqlAsync(sql)])
      expect(results.sort()).toEqual(['0', '0', '1'])
      expect(state(dep)).toBe('refund_pending,2,-')
      expect(depositStatus(staff.deposit!.id)).toBe('refund_failed')
    })

    // W6c (W6b Finding A): the provider reports the refund we recorded as succeeded has failed after all.
    it('W6c: refunded -> refund_failed only for the recorded refund id, once, actor provider; then staff Retry starts attempt 2', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'w6c-reversed')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(dep, 1, 're_w6c')
      expect(finish(dep, 1, 'refunded', 're_w6c')).toBe('1')
      expect(state(dep)).toBe('refunded,1,re_w6c')

      expect(finish(dep, null, 'refund_failed', 're_unknown')).toBe('0')
      expect(finish(dep, null, 'refund_failed', null)).toBe('0')
      expect(finish(dep, null, 'refunded', 're_w6c')).toBe('0')
      expect(state(dep)).toBe('refunded,1,re_w6c')

      expect(finish(dep, null, 'refund_failed', 're_w6c')).toBe('1')
      expect(state(dep)).toBe('refund_failed,1,re_w6c')
      expect(events(dep)).toBe('created:system,paid:provider,refund_requested:user,refund_succeeded:provider,refund_failed:provider')
      expect(psql(`SELECT provider_ref FROM deposit_events WHERE deposit_id = '${dep}' AND event_type = 'refund_failed'`)).toBe('re_w6c')
      // Stripe sends refund.updated (failed) and refund.failed: the second is a no-op.
      expect(finish(dep, null, 'refund_failed', 're_w6c')).toBe('0')
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${dep}' AND event_type = 'refund_failed'`)).toBe('1')
      expect(psql(`SELECT refund_reason FROM booking_deposits WHERE id = '${dep}'`)).toBe('staff')

      expect(begin(dep, rid, 'refund_failed')).toBe('2')
      expect(state(dep)).toBe('refund_pending,2,-')
    })

    it("W6c: an older attempt's id failing, or a dashboard refund with no id of ours, leaves refunded alone", () => {
      const rid = restaurant()
      const older = paidCancelled(rid, 'w6c-older')
      const dep = older.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(finish(dep, 1, 'refund_failed', 're_o1')).toBe('1')
      expect(begin(dep, rid, 'refund_failed')).toBe('2')
      record(dep, 2, 're_o2')
      expect(finish(dep, null, 'refunded', 're_o2')).toBe('1')
      expect(finish(dep, null, 'refund_failed', 're_o1')).toBe('0')
      expect(state(dep)).toBe('refunded,2,re_o2')

      const dashboard = paidCancelled(rid, 'w6c-dashboard')
      expect(settleProvider(dashboard.deposit!.id)).toBe('1')
      expect(finish(dashboard.deposit!.id, null, 'refund_failed', 're_dash')).toBe('0')
      expect(state(dashboard.deposit!.id)).toBe('refunded,0,-')
    })

    it('W6c: three concurrent failed calls for the recorded id -> one transition, one event', async () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'w6c-race')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(finish(dep, 1, 'refunded', 're_race')).toBe('1')
      const sql = asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', NULL, 'refund_failed', 're_race', 'provider')`)
      const results = await Promise.all([psqlAsync(sql), psqlAsync(sql), psqlAsync(sql)])
      expect(results.sort()).toEqual(['0', '0', '1'])
      expect(state(dep)).toBe('refund_failed,1,re_race')
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${dep}' AND event_type = 'refund_failed'`)).toBe('1')
    })

    it('W6c: the flip takes the deposit row lock and no booking row lock (lock order deposit then booking is kept)', async () => {
      const rid = restaurant()
      const bookingHeld = paidCancelled(rid, 'w6c-lock-booking')
      const depositHeld = paidCancelled(rid, 'w6c-lock-deposit')
      for (const h of [bookingHeld, depositHeld]) {
        expect(begin(h.deposit!.id, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
        expect(finish(h.deposit!.id, 1, 'refunded', `re_${h.deposit!.id.slice(0, 8)}`)).toBe('1')
      }
      const flip = (dep: string) =>
        `SET lock_timeout = '400ms'; SET ROLE service_role; SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', NULL, 'refund_failed', 're_${dep.slice(0, 8)}', 'provider')`
      const hold = (table: string, id: string) => psqlAsync(`BEGIN; SELECT 1 FROM ${table} WHERE id = '${id}' FOR UPDATE; SELECT pg_sleep(1.5); COMMIT;`)
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

      // Another transaction holds the BOOKING row: the flip does not wait for it.
      const bookingLock = hold('booking_requests', bookingHeld.row!.id)
      await wait(500)
      expect(await psqlAsync(flip(bookingHeld.deposit!.id))).toBe('1')
      await bookingLock

      // Another transaction holds the DEPOSIT row: the flip waits for it (here: times out, nothing changes).
      const depositLock = hold('booking_deposits', depositHeld.deposit!.id)
      await wait(500)
      await expect(psqlAsync(flip(depositHeld.deposit!.id))).rejects.toThrow(/lock timeout/)
      await depositLock
      expect(depositStatus(depositHeld.deposit!.id)).toBe('refunded')
      expect(await psqlAsync(flip(depositHeld.deposit!.id))).toBe('1')
    }, 20_000)

    it('W6c: a late-payment refund that flips is claimed by the late-refund sweep as attempt 2 after the backoff', () => {
      const rid = restaurant()
      const late = insertAwaiting(rid, 'w6c-late', { phone: '+85291230103' })
      const dep = late.deposit!.id
      expire(dep)
      lapse(200, dep)
      expect(paid(dep).outcome).toBe('late')
      expect(finish(dep, 1, 'refunded', 're_late')).toBe('1')
      expect(finish(dep, null, 'refund_failed', 're_late')).toBe('1')
      expect(psql(`SELECT status || ',' || refund_reason || ',' || refund_attempts FROM booking_deposits WHERE id = '${dep}'`)).toBe('refund_failed,late_payment,1')
      claimedAgo(dep, 14)
      expect(claimLate(rid)).toBe('')
      claimedAgo(dep, 16)
      expect(claimLate(rid)).toBe(`${dep}#2`)
      expect(state(dep)).toBe('refund_pending,2,-')
    })

    it('W6c r3: order. Succeeded then failed ends refund_failed; failed then a late succeeded for the same id stays refund_failed; an id the provider never failed still settles', () => {
      const rid = restaurant()
      const a = paidCancelled(rid, 'w6c-order')
      const dep = a.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(dep, 1, 're_ord')
      expect(finish(dep, 1, 'refunded', 're_ord')).toBe('1')
      expect(finish(dep, null, 'refunded', 're_ord')).toBe('0')
      expect(finish(dep, null, 'refund_failed', 're_ord')).toBe('1')
      // The out-of-order "succeeded" for the same id arrives after the failure.
      expect(finish(dep, null, 'refunded', 're_ord')).toBe('0')
      expect(state(dep)).toBe('refund_failed,1,re_ord')
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${dep}' AND event_type = 'refund_succeeded'`)).toBe('1')

      // Changed in W6d (ruling r3 point 3): an app-side failure no longer fails an attempt with a provider id, so the
      // never-failed id settles from refund_pending.
      const b = paidCancelled(rid, 'w6c-never-failed')
      const depB = b.deposit!.id
      expect(begin(depB, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(depB, 1, 're_nf')
      expect(finish(depB, 1, 'refund_failed', null)).toBe('0')
      expect(finish(depB, null, 'refunded', 're_nf')).toBe('1')
      expect(state(depB)).toBe('refunded,1,re_nf')
    })

    it('W6d: the staff-Retry race. A succeeded, A failed, Retry (attempt 2, B): a late succeeded for A changes nothing; B settles', () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'w6d-retry-race')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(dep, 1, 're_w6d_a')
      expect(finish(dep, 1, 'refunded', 're_w6d_a')).toBe('1')
      expect(finish(dep, null, 'refund_failed', 're_w6d_a')).toBe('1')
      expect(begin(dep, rid, 'refund_failed')).toBe('2')
      record(dep, 2, 're_w6d_b')
      expect(state(dep)).toBe('refund_pending,2,re_w6d_b')

      expect(finish(dep, null, 'refunded', 're_w6d_a')).toBe('0')
      expect(state(dep)).toBe('refund_pending,2,re_w6d_b')
      expect(finish(dep, null, 'refunded', 're_w6d_b')).toBe('1')
      expect(state(dep)).toBe('refunded,2,re_w6d_b')
      expect(events(dep)).toBe(
        'created:system,paid:provider,refund_requested:user,refund_succeeded:provider,refund_failed:provider,refund_requested:user,refund_succeeded:provider'
      )
    })

    it('W6d: a provider-failed id never moves a deposit to refunded, from refund_pending or refund_failed; an older id the provider never failed still settles', () => {
      const rid = restaurant()
      // refund_pending: A failed by the provider's webhook while current, then Retry (attempt 2, no id yet).
      const pending = paidCancelled(rid, 'w6d-pending')
      const depP = pending.deposit!.id
      expect(begin(depP, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(depP, 1, 're_w6d_p')
      expect(finish(depP, null, 'refund_failed', 're_w6d_p')).toBe('1')
      expect(begin(depP, rid, 'refund_failed')).toBe('2')
      expect(finish(depP, null, 'refunded', 're_w6d_p')).toBe('0')
      expect(state(depP)).toBe('refund_pending,2,-')

      // refund_failed: the refund call itself answered failed (actor provider, the id noted).
      const failed = paidCancelled(rid, 'w6d-failed')
      const depF = failed.deposit!.id
      expect(begin(depF, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(finish(depF, 1, 'refund_failed', 're_w6d_f')).toBe('1')
      expect(finish(depF, null, 'refunded', 're_w6d_f')).toBe('0')
      expect(state(depF)).toBe('refund_failed,1,re_w6d_f')
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id IN ('${depP}', '${depF}') AND event_type = 'refund_succeeded'`)).toBe('0')

      // Replaced in W6d (ruling r3 point 3): an app-side failure cannot fail an attempt whose provider id is open, so a
      // never-failed id stays refund_pending and its success settles (the reachable form of "older attempt").
      const older = paidCancelled(rid, 'w6d-older')
      const depO = older.deposit!.id
      expect(begin(depO, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(depO, 1, 're_w6d_o1')
      expect(psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${depO}', 1, 'refund_failed', NULL, 'system')`))).toBe('0')
      expect(state(depO)).toBe('refund_pending,1,re_w6d_o1')
      expect(finish(depO, null, 'refunded', 're_w6d_o1')).toBe('1')
      expect(state(depO)).toBe('refunded,1,re_w6d_o1')
    })

    it('W6d: concurrent late succeeded for the provider-failed id and succeeded for the current id -> only the current id settles, one event', async () => {
      const rid = restaurant()
      const held = paidCancelled(rid, 'w6d-concurrent')
      const dep = held.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(dep, 1, 're_w6d_c1')
      expect(finish(dep, null, 'refund_failed', 're_w6d_c1')).toBe('1')
      expect(begin(dep, rid, 'refund_failed')).toBe('2')
      record(dep, 2, 're_w6d_c2')
      const call = (ref: string) => asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', NULL, 'refunded', '${ref}', 'provider')`)
      const results = await Promise.all([psqlAsync(call('re_w6d_c1')), psqlAsync(call('re_w6d_c2')), psqlAsync(call('re_w6d_c1'))])
      expect(results).toEqual(['0', '1', '0'])
      expect(state(dep)).toBe('refunded,2,re_w6d_c2')
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${dep}' AND event_type = 'refund_succeeded'`)).toBe('1')
    })

    const pstatus = (dep: string) =>
      psql(`SELECT string_agg(attempt || '=' || provider_status || (CASE WHEN provider_status_at IS NULL THEN '' ELSE '@' END), ',' ORDER BY attempt) FROM booking_deposit_refund_attempts WHERE deposit_id = '${dep}'`)
    // W6e I-3: each refund carries its amount; unless given, the deposit's full HK$400.
    const adoptJson = (refunds: Array<[string, string, number?, string?]>) =>
      JSON.stringify(refunds.map(([ref, status, amountMinor = 40000, currency = 'HKD']) => ({ ref, status, amount_minor: amountMinor, currency })))
    const adopt = (dep: string, attempt: number, refunds: Array<[string, string, number?, string?]>) =>
      psql(asService(`SELECT status || ',' || refund_attempts || ',' || coalesce(refund_ref, '-') FROM public.adopt_booking_deposit_provider_refunds('${dep}', ${attempt}, '${adoptJson(refunds)}'::jsonb)`))
    const adoptError = (dep: string, attempt: number, json: string) =>
      error(asService(`SELECT public.adopt_booking_deposit_provider_refunds('${dep}', ${attempt}, '${json}'::jsonb)`))

    it('W6d r2: provider_status is set from the call and the webhooks; failed is terminal, succeeded only becomes failed, CHECK refuses others', () => {
      const rid = restaurant()
      const a = paidCancelled(rid, 'w6d-r2-cas')
      const dep = a.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(pstatus(dep)).toBe('1=unknown')
      record(dep, 1, 're_r2_a')
      expect(pstatus(dep)).toBe('1=pending@')
      expect(finish(dep, null, 'refunded', 're_r2_a')).toBe('1')
      expect(pstatus(dep)).toBe('1=succeeded@')
      expect(finish(dep, null, 'refunded', 're_r2_a')).toBe('0')
      // The provider fails it after it succeeded (W6c): succeeded -> failed, the deposit follows.
      expect(finish(dep, null, 'refund_failed', 're_r2_a')).toBe('1')
      expect(pstatus(dep)).toBe('1=failed@')
      expect(state(dep)).toBe('refund_failed,1,re_r2_a')
      // failed is terminal: a late succeeded, or a second failed, changes nothing.
      expect(finish(dep, null, 'refunded', 're_r2_a')).toBe('0')
      expect(finish(dep, null, 'refund_failed', 're_r2_a')).toBe('0')
      expect(pstatus(dep)).toBe('1=failed@')
      expect(error(`UPDATE booking_deposit_refund_attempts SET provider_status = 'canceled' WHERE deposit_id = '${dep}'`)).toMatch(/check constraint/)
      expect(error(asService(`SELECT public.booking_deposit_set_attempt_status('${dep}', 1, 'unknown')`))).toMatch(/not allowed|permission denied/)
    })

    it('W6d r2: the deposit follows its attempts: any succeeded -> refunded; any unknown or pending -> refund_pending; all failed -> refund_failed', () => {
      const rid = restaurant()
      const a = paidCancelled(rid, 'w6d-r2-derive')
      const dep = a.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(finish(dep, 1, 'refund_failed', 're_r2_d1')).toBe('1')
      expect(state(dep)).toBe('refund_failed,1,re_r2_d1')
      expect(begin(dep, rid, 'refund_failed')).toBe('2')
      expect(state(dep)).toBe('refund_pending,2,-')
      expect(pstatus(dep)).toBe('1=failed@,2=unknown')
      // An app-side failure naming no refund settles an attempt with no id (all failed again).
      expect(psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', 2, 'refund_failed', NULL, 'system')`))).toBe('1')
      expect(state(dep)).toBe('refund_failed,2,-')
      expect(begin(dep, rid, 'refund_failed')).toBe('3')
      record(dep, 3, 're_r2_d3')
      // ... but not an attempt that has a provider refund id: the provider's status rules.
      expect(psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', 3, 'refund_failed', NULL, 'system')`))).toBe('0')
      expect(state(dep)).toBe('refund_pending,3,re_r2_d3')
      expect(finish(dep, null, 'refunded', 're_r2_d3')).toBe('1')
      expect(state(dep)).toBe('refunded,3,re_r2_d3')
      expect(pstatus(dep)).toBe('1=failed@,2=failed@,3=succeeded@')
      expect(events(dep)).toBe(
        'created:system,paid:provider,refund_requested:user,refund_failed:provider,refund_requested:user,refund_failed:system,refund_requested:user,refund_succeeded:provider'
      )
    })

    it('W6d r2: adopt. A pending refund the provider has (recorded or not) is adopted, the new attempt made none; a succeeded one ends refunded; only refund_pending at that attempt', () => {
      const rid = restaurant()
      // Attempt 1 failed in the app (no id), but the provider made re_r2_p (pending, recorded nowhere).
      const a = paidCancelled(rid, 'w6d-r2-adopt')
      const dep = a.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', 1, 'refund_failed', NULL, 'system')`))).toBe('1')
      expect(begin(dep, rid, 'refund_failed')).toBe('2')
      expect(adopt(dep, 1, [['re_r2_p', 'pending']])).toBe('')
      expect(adopt(dep, 2, [['re_r2_p', 'pending']])).toBe('refund_pending,2,re_r2_p')
      expect(pstatus(dep)).toBe('1=failed@,2=pending@')
      expect(attempts(dep)).toBe('1=-,2=re_r2_p')
      expect(finish(dep, null, 'refunded', 're_r2_p')).toBe('1')
      expect(state(dep)).toBe('refunded,2,re_r2_p')

      // A listed refund recorded on an attempt takes its status there; an unrecorded live one goes on the current attempt.
      const b = paidCancelled(rid, 'w6d-r2-adopt-b')
      const depB = b.deposit!.id
      expect(begin(depB, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(depB, 1, 're_r2_b1')
      expect(finish(depB, 1, 'refund_failed', 're_r2_b1')).toBe('1')
      expect(begin(depB, rid, 'refund_failed')).toBe('2')
      expect(error(asService(`SELECT public.adopt_booking_deposit_provider_refunds('${depB}', 2, '[{"ref":"re_x","status":"canceled"}]'::jsonb)`))).toMatch(/bad refund/)
      expect(adopt(depB, 2, [['re_r2_b1', 'failed'], ['re_r2_b2', 'pending']])).toBe('refund_pending,2,re_r2_b2')
      expect(pstatus(depB)).toBe('1=failed@,2=pending@')

      // A succeeded one the provider has, recorded nowhere, on a timed-out attempt (no id): refunded, one event.
      const c = paidCancelled(rid, 'w6d-r2-adopt-c')
      const depC = c.deposit!.id
      expect(begin(depC, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(adopt(depC, 1, [['re_r2_c0', 'failed'], ['re_r2_c', 'succeeded']])).toBe('refunded,1,re_r2_c')
      expect(pstatus(depC)).toBe('1=succeeded@')
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${depC}' AND event_type = 'refund_succeeded' AND actor_kind = 'provider' AND provider_ref = 're_r2_c'`)).toBe('1')
      // Not refund_pending any more: nothing changes.
      expect(adopt(depC, 1, [['re_r2_c', 'failed']])).toBe('')
      expect(pstatus(depC)).toBe('1=succeeded@')
    })

    it('W6e I-3: adopt refuses a partial total (pending + succeeded in the deposit currency below the amount) and changes nothing; a full total is adopted', () => {
      const rid = restaurant()
      const a = paidCancelled(rid, 'w6e-adopt-partial')
      const dep = a.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      // HK$100 of HK$400 refunded in the dashboard.
      expect(adoptError(dep, 1, adoptJson([['re_e_part', 'succeeded', 10000]]))).toMatch(/partial total 10000 of 40000/)
      // A failed full refund does not count; another currency does not count.
      expect(adoptError(dep, 1, adoptJson([['re_e_f', 'failed'], ['re_e_p', 'pending', 30000]]))).toMatch(/partial total 30000 of 40000/)
      expect(adoptError(dep, 1, adoptJson([['re_e_usd', 'succeeded', 40000, 'USD']]))).toMatch(/partial total 0 of 40000/)
      expect(adoptError(dep, 1, '[]')).toMatch(/partial total 0 of 40000/)
      // A refund without an amount (or a bad currency) is a bad refund.
      expect(adoptError(dep, 1, '[{"ref":"re_e_x","status":"succeeded"}]')).toMatch(/bad refund/)
      expect(adoptError(dep, 1, '[{"ref":"re_e_x","status":"succeeded","amount_minor":40000,"currency":"hkd"}]')).toMatch(/bad refund/)
      expect(adoptError(dep, 1, '[{"ref":"re_e_x","status":"succeeded","amount_minor":-1,"currency":"HKD"}]')).toMatch(/bad refund/)
      // Nothing changed.
      expect(state(dep)).toBe('refund_pending,1,-')
      expect(pstatus(dep)).toBe('1=unknown')
      expect(attempts(dep)).toBe('1=-')
      expect(events(dep)).toBe('created:system,paid:provider,refund_requested:user')
      // W6f (re-review I-4, team-lead ruling): replaces W6e "two partials that add up -> adopted". A total split
      // over two refunds is refused and changes nothing; one full refund is adopted, refunded with one event.
      expect(adoptError(dep, 1, adoptJson([['re_e_p1', 'pending', 15000], ['re_e_s1', 'succeeded', 25000]]))).toMatch(/partial total 40000 of 40000 \(2 live refunds\)/)
      expect(state(dep)).toBe('refund_pending,1,-')
      expect(attempts(dep)).toBe('1=-')
      expect(adopt(dep, 1, [['re_e_s1', 'succeeded']])).toBe('refunded,1,re_e_s1')
      expect(pstatus(dep)).toBe('1=succeeded@')
      expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${dep}' AND event_type = 'refund_succeeded'`)).toBe('1')
      // Not refund_pending any more: nothing changes and nothing raises, whatever the total.
      expect(adopt(dep, 1, [['re_e_part', 'succeeded', 10000]])).toBe('')
    })

    it('W6f I-4: adopt raises on a total split over several refunds (any mix of pending and succeeded) and changes nothing; one full refund next to failed ones is adopted', () => {
      const rid = restaurant()
      const a = paidCancelled(rid, 'w6f-adopt-split')
      const dep = a.deposit!.id
      expect(begin(dep, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      expect(adoptError(dep, 1, adoptJson([['re_f_s1', 'succeeded', 25000], ['re_f_s2', 'succeeded', 15000]]))).toMatch(/partial total 40000 of 40000 \(2 live refunds\)/)
      expect(adoptError(dep, 1, adoptJson([['re_f_p1', 'pending', 20000], ['re_f_p2', 'pending', 20000]]))).toMatch(/\(2 live refunds\)/)
      // A full refund next to another live one is still not ONE refund covering the deposit.
      expect(adoptError(dep, 1, adoptJson([['re_f_full', 'succeeded'], ['re_f_more', 'pending', 100]]))).toMatch(/\(2 live refunds\)/)
      // A full refund in another currency next to a full HKD one: two live refunds.
      expect(adoptError(dep, 1, adoptJson([['re_f_hkd', 'succeeded'], ['re_f_usd', 'succeeded', 40000, 'USD']]))).toMatch(/\(2 live refunds\)/)
      expect(state(dep)).toBe('refund_pending,1,-')
      expect(pstatus(dep)).toBe('1=unknown')
      expect(attempts(dep)).toBe('1=-')
      expect(events(dep)).toBe('created:system,paid:provider,refund_requested:user')
      // One full refund next to failed ones (a failed full and a failed part): adopted.
      expect(adopt(dep, 1, [['re_f_x', 'failed'], ['re_f_y', 'failed', 10000], ['re_f_one', 'pending']])).toBe('refund_pending,1,re_f_one')
      expect(pstatus(dep)).toBe('1=pending@')
      expect(attempts(dep)).toBe('1=re_f_one')
    })

    it('W6d r2: anon and authenticated cannot execute the adopt RPC', () => {
      for (const role of ['anon', 'authenticated']) {
        expect(error(`SET ROLE ${role}; SELECT public.adopt_booking_deposit_provider_refunds('${randomUUID()}', 1, '[]'::jsonb)`)).toMatch(/permission denied/)
      }
    })

    it('finding 1: the late-payment refund claims attempt 1; the stalled list returns only refund_pending rows with no id older than the cutoff', () => {
      const rid = restaurant()
      const late = insertAwaiting(rid, 'late', { phone: '+85291230011' })
      expire(late.deposit!.id)
      lapse(200, late.deposit!.id)
      expect(paid(late.deposit!.id).outcome).toBe('late')
      expect(attempts(late.deposit!.id)).toBe('1=-')
      expect(paid(late.deposit!.id).outcome).toBe('duplicate')
      expect(state(late.deposit!.id)).toBe('refund_pending,1,-')

      const fresh = paidCancelled(rid, 'fresh')
      expect(begin(fresh.deposit!.id, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      const withRef = paidCancelled(rid, 'with-ref')
      expect(begin(withRef.deposit!.id, rid, 'paid', "ARRAY['cancelled']")).toBe('1')
      record(withRef.deposit!.id, 1, 're_w')
      psql(`UPDATE booking_deposits SET updated_at = now() - interval '11 minutes' WHERE id IN ('${late.deposit!.id}', '${withRef.deposit!.id}')`)
      const stalled = psql(
        asService(`SELECT coalesce(string_agg(id::text, ','), '') FROM public.stalled_booking_deposit_refunds(50, 600) WHERE restaurant_id = '${rid}'`)
      )
      expect(stalled).toBe(late.deposit!.id)
    })
  })

  describe('W6f F2: pending refunds the sweep reads back from the provider', () => {
    const begin = (dep: string, rid: string, from = 'paid') =>
      psql(asService(`SELECT coalesce(string_agg(refund_attempts::text, ','), '') FROM public.begin_booking_deposit_refund('${dep}', '${rid}', '${from}', 'staff', ARRAY['cancelled'], 'user', '${randomUUID()}', now())`))
    const finish = (dep: string, attempt: number | null, outcome: string, ref: string | null) =>
      psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${dep}', ${attempt ?? 'NULL'}, '${outcome}', ${ref ? `'${ref}'` : 'NULL'}, 'provider')`))
    const record = (dep: string, attempt: number, ref: string) =>
      psql(asService(`SELECT public.record_booking_deposit_refund_ref('${dep}', ${attempt}, '${ref}')`))
    const age = (dep: string, minutes: number) =>
      psql(`UPDATE booking_deposit_refund_attempts SET provider_status_at = now() - make_interval(mins => ${minutes}) WHERE deposit_id = '${dep}' AND provider_status_at IS NOT NULL`)
    const listed = (rid: string, olderThanSeconds = 900) =>
      psql(
        asService(
          `SELECT coalesce(string_agg((t.deposit_row->>'id') || ':' || t.attempt_no || ':' || t.attempt_ref, ',' ORDER BY t.n), '') FROM public.pending_booking_deposit_refunds(50, ${olderThanSeconds}) WITH ORDINALITY AS t(deposit_row, attempt_no, attempt_ref, n) WHERE t.deposit_row->>'restaurant_id' = '${rid}'`
        )
      )
    function paidCancelled(rid: string, name: string) {
      const held = insertAwaiting(rid, name, { phone: `+8529${Math.floor(1e7 + Math.random() * 8e7)}`, party: 1 })
      paid(held.deposit!.id)
      psql(`UPDATE booking_requests SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff' WHERE id = '${held.row!.id}'`)
      return held.deposit!.id
    }

    it('returns refund_pending attempts pending with a recorded id older than the cutoff, with that id; not young ones, ones with no id, settled ones or other deposits', () => {
      const rid = restaurant()
      const old = paidCancelled(rid, 'w6f-old')
      expect(begin(old, rid)).toBe('1')
      record(old, 1, 're_f2_old')
      age(old, 16)
      const young = paidCancelled(rid, 'w6f-young')
      expect(begin(young, rid)).toBe('1')
      record(young, 1, 're_f2_young')
      age(young, 14)
      const noRef = paidCancelled(rid, 'w6f-noref')
      expect(begin(noRef, rid)).toBe('1')
      psql(`UPDATE booking_deposit_refund_attempts SET provider_status = 'pending', provider_status_at = now() - interval '1 hour' WHERE deposit_id = '${noRef}'`)
      const settled = paidCancelled(rid, 'w6f-settled')
      expect(begin(settled, rid)).toBe('1')
      record(settled, 1, 're_f2_settled')
      expect(finish(settled, null, 'refunded', 're_f2_settled')).toBe('1')
      age(settled, 16)
      // Attempt 2 of a retried deposit: the old failed attempt 1 is not listed, the pending attempt 2 is, with its id.
      const retried = paidCancelled(rid, 'w6f-retried')
      expect(begin(retried, rid)).toBe('1')
      record(retried, 1, 're_f2_r1')
      expect(finish(retried, null, 'refund_failed', 're_f2_r1')).toBe('1')
      expect(begin(retried, rid, 'refund_failed')).toBe('2')
      record(retried, 2, 're_f2_r2')
      age(retried, 20)

      // Oldest provider status first.
      expect(listed(rid)).toBe(`${retried}:2:re_f2_r2,${old}:1:re_f2_old`)
      // The age is the database clock against the cutoff: 13 minutes takes the young one too.
      expect(listed(rid, 13 * 60)).toBe(`${retried}:2:re_f2_r2,${old}:1:re_f2_old,${young}:1:re_f2_young`)
      // Read only: nothing changed.
      expect(psql(`SELECT status FROM booking_deposits WHERE id = '${old}'`)).toBe('refund_pending')
      // The deposit row comes without its link token hash.
      expect(psql(asService(`SELECT count(*) FROM public.pending_booking_deposit_refunds(50, 900) WHERE deposit_row ? 'link_token_hash'`))).toBe('0')
      // Settled through the webhook's finish path (attempt NULL, the id, actor provider), it is no longer listed.
      expect(finish(old, null, 'refunded', 're_f2_old')).toBe('1')
      expect(listed(rid)).toBe(`${retried}:2:re_f2_r2`)
    })

    it('anon and authenticated cannot execute the listing', () => {
      for (const role of ['anon', 'authenticated']) {
        expect(error(`SET ROLE ${role}; SELECT * FROM public.pending_booking_deposit_refunds(1, 900)`)).toMatch(/permission denied/)
      }
    })
  })

  it('shape: a deposit only with awaiting_deposit, no unknown deposit keys, no other status; amount > 0', () => {
    const rid = restaurant()
    const q = (status: string, dep: string) =>
      asService(`SELECT public.insert_booking_request_if_room('${row(rid, 'shape')}'::jsonb, NULL, NULL, NULL, NULL, NULL, '${status}', ${dep}, NULL)`)
    expect(error(q('awaiting_deposit', 'NULL'))).toContain('a deposit is required exactly for awaiting_deposit')
    expect(error(q('pending', `'${deposit(rid)}'::jsonb`))).toContain('a deposit is required exactly for awaiting_deposit')
    expect(error(q('confirmed', 'NULL'))).toContain('status confirmed is not allowed')
    expect(error(q('awaiting_deposit', `'${deposit(rid, { status: 'paid' })}'::jsonb`))).toContain('deposit key status is not allowed')
    expect(error(q('awaiting_deposit', `'${deposit(rid, { amount_minor: 0 })}'::jsonb`))).toContain('booking_deposits_amount_minor_check')
    expect(Number(psql(`SELECT count(*) FROM booking_requests WHERE restaurant_id = '${rid}'`))).toBe(0)
  })

  it('R60: deposit_events is append-only (UPDATE refused, even for the table owner)', () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'audit')
    expect(error(`UPDATE deposit_events SET actor_kind = 'cron' WHERE deposit_id = '${held.deposit!.id}'`)).toContain('append-only')
    expect(error(`SET ROLE service_role; DELETE FROM deposit_events WHERE deposit_id = '${held.deposit!.id}'`)).toContain('permission denied')
  })

  it('a booking with a deposit cannot be deleted on its own (purges never orphan money); the restaurant cascade removes both', () => {
    const rid = restaurant()
    const held = insertAwaiting(rid, 'fk')
    expect(error(`DELETE FROM booking_requests WHERE id = '${held.row!.id}'`)).toContain('booking_deposits_booking_id_fkey')
  })

  it('R58: anon and authenticated cannot execute any 097 function and read no deposit rows', () => {
    const rid = restaurant()
    insertAwaiting(rid, 'grants')
    const id = randomUUID()
    const fns = [
      `SELECT public.insert_booking_request_if_room('{}'::jsonb, NULL, NULL, NULL, NULL, NULL, 'pending', NULL, NULL)`,
      `SELECT * FROM public.lapse_expired_booking_deposits(1)`,
      `SELECT * FROM public.abandon_booking_deposit('${id}')`,
      `SELECT public.mark_booking_deposit_paid('${id}', 'p', now())`,
      `SELECT * FROM public.booking_deposit_attach_session('${id}', 's', 'https://x')`,
      `SELECT * FROM public.begin_booking_deposit_refund('${id}', '${id}', 'paid', 'staff', ARRAY['cancelled'], 'user', '${id}', now())`,
      `SELECT * FROM public.finish_booking_deposit_refund('${id}', 1, 'refunded', NULL, 'provider')`,
      `SELECT public.record_booking_deposit_refund_ref('${id}', 1, 're_x')`,
      `SELECT * FROM public.stalled_booking_deposit_refunds(1, 600)`,
      `SELECT * FROM public.keep_booking_deposit('${id}', '${id}', ARRAY['cancelled'], '${id}', now())`,
      // W6-fix
      `SELECT * FROM public.claim_late_booking_deposit_refund_retries(1, 5, 900, 4)`,
      `SELECT * FROM public.settle_provider_refunded_booking_deposit('${id}')`,
      `SELECT public.booking_deposit_refund_attempt_of('${id}', 're_x')`,
    ]
    for (const role of ['anon', 'authenticated']) {
      for (const fn of fns) expect(error(`SET ROLE ${role}; ${fn}`), `${role}: ${fn}`).toContain('permission denied for function')
      for (const table of ['booking_deposits', 'deposit_events', 'merchant_payment_accounts', 'booking_deposit_refund_attempts']) {
        const out = error(`SET ROLE ${role}; SELECT count(*) FROM ${table}`)
        expect(out === '' ? psql(`SET ROLE ${role}; SELECT count(*) FROM ${table}`) : 'denied').not.toBe('1')
      }
    }
  })

  it('merchant_payment_accounts: one per provider per restaurant; a provider account links to one restaurant; active needs charges', () => {
    const a = restaurant()
    const b = restaurant()
    psql(`INSERT INTO merchant_payment_accounts (restaurant_id, provider_code, provider_account_id) VALUES ('${a}', 'stripe', 'acct_A')`)
    expect(error(`INSERT INTO merchant_payment_accounts (restaurant_id, provider_code, provider_account_id) VALUES ('${a}', 'stripe', 'acct_A2')`)).toContain(
      'merchant_payment_accounts_one_per_provider'
    )
    expect(error(`INSERT INTO merchant_payment_accounts (restaurant_id, provider_code, provider_account_id) VALUES ('${b}', 'stripe', 'acct_A')`)).toContain(
      'merchant_payment_accounts_provider_account_once'
    )
    expect(error(`UPDATE merchant_payment_accounts SET status = 'active' WHERE restaurant_id = '${a}'`)).toContain('merchant_payment_accounts_active_ready')
  })

  // BOOK-014 W4 (spec AC-11, R60): the staff create RPCs.
  const staffArgs = (rid: string, actor: string, phone: string | null = '+85291239999') =>
    `'${rid}', NULL, ${phone === null ? 'NULL' : `'${phone}'`}, 'staff-made', 4, '${DAY}', '19:00', NULL, true, '${actor}', now(), '[]'::jsonb`

  it('W4: staff_create_deposit_booking saves awaiting_deposit (source staff, created_by) with its awaiting deposit and the created event by the user', () => {
    const rid = restaurant()
    const actor = randomUUID()
    const dep = deposit(rid, { hold_expires_at: new Date(Date.now() + 24 * 3_600_000).toISOString() })
    const out = JSON.parse(psql(asService(`SELECT public.staff_create_deposit_booking(${staffArgs(rid, actor)}, '${dep}'::jsonb)`))) as {
      row: { id: string; status: string; source: string; created_by: string; notify_diner: boolean }
      deposit: { id: string; status: string; booking_id: string }
    }
    expect(out.row).toMatchObject({ status: 'awaiting_deposit', source: 'staff', created_by: actor, notify_diner: true })
    expect(out.deposit).toMatchObject({ status: 'awaiting', booking_id: out.row.id })
    expect(events(out.deposit.id)).toBe('created:user')
    expect(psql(`SELECT actor_user_id FROM deposit_events WHERE deposit_id = '${out.deposit.id}' AND event_type = 'created'`)).toBe(actor)
    expect(psql(`SELECT data_json->>'deposit' FROM events WHERE type = 'booking.staff_created' AND data_json->>'bookingId' = '${out.row.id}'`)).toBe('required')
    // The hold counts in the room (as booking_room_refusal sees it).
    expect(guests(rid)).toEqual({ [DAY]: { '19:00': 4 } })
    // Paid -> confirmed by its creator.
    expect(paid(out.deposit.id).booking?.status).toBe('confirmed')
    expect(psql(`SELECT decided_by FROM booking_requests WHERE id = '${out.row.id}'`)).toBe(actor)
  })

  it('W4: staff_create_deposit_booking refuses without a phone, a deposit or an actor, and an unknown deposit key', () => {
    const rid = restaurant()
    const actor = randomUUID()
    const dep = deposit(rid)
    expect(error(asService(`SELECT public.staff_create_deposit_booking(${staffArgs(rid, actor, null)}, '${dep}'::jsonb)`))).not.toBe('')
    expect(error(asService(`SELECT public.staff_create_deposit_booking(${staffArgs(rid, actor)}, NULL)`))).not.toBe('')
    expect(error(asService(`SELECT public.staff_create_deposit_booking(${staffArgs(rid, actor).replace(`'${actor}'`, 'NULL')}, '${dep}'::jsonb)`))).not.toBe('')
    const bad = JSON.stringify({ ...JSON.parse(dep), status: 'paid' })
    expect(error(asService(`SELECT public.staff_create_deposit_booking(${staffArgs(rid, actor)}, '${bad}'::jsonb)`))).not.toBe('')
    expect(psql(`SELECT count(*) FROM booking_requests WHERE restaurant_id = '${rid}'`)).toBe('0')
  })

  it('W4: staff_create_booking_waiving_deposit creates the confirmed booking and one waived event (no deposit row) naming the booking, user and amount', () => {
    const rid = restaurant()
    const actor = randomUUID()
    const id = psql(asService(`SELECT id FROM public.staff_create_booking_waiving_deposit(${staffArgs(rid, actor)}, 40000, 'HKD')`))
    expect(statusOf(id)).toBe('confirmed')
    expect(psql(`SELECT count(*) FROM booking_deposits WHERE booking_id = '${id}'`)).toBe('0')
    expect(psql(`SELECT event_type || ':' || actor_kind || ':' || actor_user_id || ':' || coalesce(deposit_id::text, 'null') FROM deposit_events WHERE booking_id = '${id}'`)).toBe(
      `waived:user:${actor}:null`
    )
    expect(psql(`SELECT amount_minor || ' ' || currency FROM deposit_events WHERE booking_id = '${id}'`)).toBe('40000 HKD')
  })

  it('W4: deposit_events needs a deposit, except a waived event that names its booking', () => {
    const rid = restaurant()
    const id = psql(asService(`SELECT id FROM public.staff_create_booking(${staffArgs(rid, randomUUID())})`))
    expect(error(`INSERT INTO deposit_events (restaurant_id, event_type, actor_kind, actor_user_id, booking_id) VALUES ('${rid}', 'kept', 'user', '${rid}', '${id}')`)).toContain('deposit_events_subject')
    expect(error(`INSERT INTO deposit_events (restaurant_id, event_type, actor_kind, actor_user_id) VALUES ('${rid}', 'waived', 'user', '${rid}')`)).toContain('deposit_events_subject')
  })

  it('W4 R58: anon and authenticated cannot execute the staff deposit create RPCs', () => {
    const rid = restaurant()
    const actor = randomUUID()
    for (const role of ['anon', 'authenticated']) {
      expect(error(`SET ROLE ${role}; SELECT public.staff_create_deposit_booking(${staffArgs(rid, actor)}, '${deposit(rid)}'::jsonb)`)).toContain('permission denied for function')
      expect(error(`SET ROLE ${role}; SELECT * FROM public.staff_create_booking_waiving_deposit(${staffArgs(rid, actor)}, 1, 'HKD')`)).toContain('permission denied for function')
    }
  })
})
