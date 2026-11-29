/**
 * DB INTEGRATION TESTS for migration 098 (BOOK-017; threat R67, R68, R69, R70).
 * A CAS race, a CHECK and a grant cannot be shown by a fake (memory: fakes hid
 * schema mismatch), so they run against a real Postgres with every migration
 * 001..098 applied:
 *
 *   scripts/book-017/scratch-db.sh up
 *   RUN_DB_TESTS=1 PGPORT=55516 npx vitest run src/infrastructure/supabase/__tests__/book017-refunded-elsewhere.db.test.ts
 *   scripts/book-017/scratch-db.sh down
 *
 * Calls run as service_role (the only role granted EXECUTE). Each test's rows
 * belong to a restaurant it creates and deletes (cleanup deletes only what the
 * run created).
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
  port: process.env.PGPORT ?? '55516',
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
const STAFF = '7c0f4a3e-0000-4000-8000-0000000017aa'
const created: string[] = []

function restaurant(): string {
  const id = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${id}', 'BOOK-017', 'book017-${id}', '+85230000000')`)
  created.push(id)
  return id
}

afterEach(() => {
  for (const id of created.splice(0)) psql(`DELETE FROM restaurants WHERE id = '${id}'`)
})

/** A paid deposit (booking then cancelled), via 097's own RPCs. */
function paidDeposit(rid: string, phone = '+85291234567'): { depositId: string; bookingId: string } {
  const row = JSON.stringify({
    restaurant_id: rid, member_id: null, phone, name: 'book017', party_size: 4, booking_date: DAY, booking_time: '19:00',
    notes: null, source: 'chat', campaign_id: null, token: null,
  })
  const dep = JSON.stringify({
    id: randomUUID(), provider_code: 'test', account_id: null, provider_account_id: `acct_${rid.slice(0, 8)}`, amount_minor: 40000,
    currency: 'HKD', hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    link_token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
  })
  const out = JSON.parse(
    psql(asService(`SELECT public.insert_booking_request_if_room('${row}'::jsonb, NULL, NULL, NULL, 10, NULL, 'awaiting_deposit', '${dep}'::jsonb, 3)`))
  ) as { ok: boolean; row: { id: string }; deposit: { id: string } }
  expect(out.ok).toBe(true)
  psql(asService(`SELECT public.mark_booking_deposit_paid('${out.deposit.id}', 'pay_${out.deposit.id.slice(0, 8)}', now())`))
  psql(`UPDATE booking_requests SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'staff' WHERE id = '${out.row.id}'`)
  return { depositId: out.deposit.id, bookingId: out.row.id }
}

const begin = (rid: string, depositId: string, from = 'paid') =>
  psql(asService(`SELECT count(*) FROM public.begin_booking_deposit_refund('${depositId}', '${rid}', '${from}', 'staff', ARRAY['cancelled'], 'user', '${STAFF}', now())`))
const recordRef = (depositId: string, attempt: number, ref: string) =>
  psql(asService(`SELECT public.record_booking_deposit_refund_ref('${depositId}', ${attempt}, '${ref}')`))
const finish = (depositId: string, outcome: 'refunded' | 'refund_failed', ref: string, attempt: number | null = null) =>
  psql(asService(`SELECT count(*) FROM public.finish_booking_deposit_refund('${depositId}', ${attempt ?? 'NULL'}, '${outcome}', '${ref}', 'provider')`))

/** paid -> refund_pending (attempt 1, ref) -> the provider's read says failed -> refund_failed. */
function refundFailedDeposit(rid: string, phone?: string) {
  const ids = paidDeposit(rid, phone)
  const ref = `re_${ids.depositId.slice(0, 8)}`
  expect(begin(rid, ids.depositId)).toBe('1')
  recordRef(ids.depositId, 1, ref)
  expect(finish(ids.depositId, 'refund_failed', ref)).toBe('1')
  expect(depositStatus(ids.depositId)).toBe('refund_failed')
  return { ...ids, ref }
}

const depositStatus = (id: string) => psql(`SELECT status FROM booking_deposits WHERE id = '${id}'`)
const events = (id: string) =>
  psql(`SELECT coalesce(string_agg(event_type || ':' || actor_kind, ',' ORDER BY created_at, event_type), '') FROM deposit_events WHERE deposit_id = '${id}'`)
const mark = (depositId: string, rid: string, user = STAFF) =>
  psql(asService(`SELECT coalesce(string_agg(status, ','), '') FROM public.mark_booking_deposit_refunded_elsewhere('${depositId}', '${rid}', '${user}')`))
const note = (depositId: string, ref: string, reason: string) =>
  psql(asService(`SELECT public.note_booking_deposit_refund_failure('${depositId}', '${ref}', '${reason}')`))
const attemptReason = (depositId: string, attempt = 1) =>
  psql(`SELECT coalesce(failure_reason, 'NULL') FROM booking_deposit_refund_attempts WHERE deposit_id = '${depositId}' AND attempt = ${attempt}`)
const cardFlag = (depositId: string) => psql(`SELECT refund_card_unavailable FROM booking_deposits WHERE id = '${depositId}'`)

d('BOOK-017 migration 098 on real Postgres', () => {
  it('098 is applied: the attempt failure_reason and deposit refund_card_unavailable columns exist (default false)', () => {
    const rid = restaurant()
    const { depositId } = paidDeposit(rid)
    expect(cardFlag(depositId)).toBe('f')
    expect(psql(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'booking_deposit_refund_attempts' AND column_name = 'failure_reason'`)).toBe('1')
  })

  it('R68/R69: refund_failed -> refunded_elsewhere, one deposit_events row naming the staff user, at the database time', () => {
    const rid = restaurant()
    const { depositId } = refundFailedDeposit(rid)
    const before = events(depositId)
    expect(mark(depositId, rid)).toBe('refunded_elsewhere')
    expect(depositStatus(depositId)).toBe('refunded_elsewhere')
    expect(events(depositId)).toBe(`${before},refunded_elsewhere:user`)
    const ev = psql(
      `SELECT actor_user_id || '|' || amount_minor || '|' || currency || '|' || (abs(extract(epoch FROM created_at - now())) < 60)
         FROM deposit_events WHERE deposit_id = '${depositId}' AND event_type = 'refunded_elsewhere'`
    )
    expect(ev).toBe(`${STAFF}|40000|HKD|true`)
    // decided_by / decided_at keep the refund decision.
    expect(psql(`SELECT decided_by FROM booking_deposits WHERE id = '${depositId}'`)).toBe(STAFF)
  })

  it('R68: from paid, refund_pending, refunded, kept and refunded_elsewhere nothing changes and no event is written', () => {
    const rid = restaurant()
    const paidOne = paidDeposit(rid, '+85291230101')

    const pending = paidDeposit(rid, '+85291230102')
    begin(rid, pending.depositId)

    const refunded = paidDeposit(rid, '+85291230103')
    begin(rid, refunded.depositId)
    recordRef(refunded.depositId, 1, 're_ok_103')
    finish(refunded.depositId, 'refunded', 're_ok_103')

    const kept = paidDeposit(rid, '+85291230104')
    psql(asService(`SELECT count(*) FROM public.keep_booking_deposit('${kept.depositId}', '${rid}', ARRAY['cancelled'], '${STAFF}', now())`))

    const elsewhere = refundFailedDeposit(rid, '+85291230105')
    expect(mark(elsewhere.depositId, rid)).toBe('refunded_elsewhere')

    const cases: Array<[string, string]> = [
      [paidOne.depositId, 'paid'], [pending.depositId, 'refund_pending'], [refunded.depositId, 'refunded'], [kept.depositId, 'kept'],
      [elsewhere.depositId, 'refunded_elsewhere'],
    ]
    for (const [id, status] of cases) {
      expect(depositStatus(id)).toBe(status)
      const evs = events(id)
      expect(mark(id, rid)).toBe('')
      expect(depositStatus(id)).toBe(status)
      expect(events(id)).toBe(evs)
    }
  })

  it("R67: another restaurant's id changes nothing; a late-payment refund_failed is not staff's to close", () => {
    const rid = restaurant()
    const other = restaurant()
    const { depositId } = refundFailedDeposit(rid)
    expect(mark(depositId, other)).toBe('')
    expect(depositStatus(depositId)).toBe('refund_failed')

    psql(`UPDATE booking_deposits SET refund_reason = 'late_payment' WHERE id = '${depositId}'`)
    expect(mark(depositId, rid)).toBe('')
    expect(depositStatus(depositId)).toBe('refund_failed')
    expect(events(depositId)).not.toContain('refunded_elsewhere')
  })

  it('R68: two concurrent presses -> exactly one moves and exactly one event row', async () => {
    const rid = restaurant()
    const { depositId } = refundFailedDeposit(rid)
    const press = () =>
      psqlAsync(asService(`SELECT count(*) FROM public.mark_booking_deposit_refunded_elsewhere('${depositId}', '${rid}', '${STAFF}')`))
    const results = await Promise.all([press(), press(), press()])
    expect(results.sort()).toEqual(['0', '0', '1'])
    expect(psql(`SELECT count(*) FROM deposit_events WHERE deposit_id = '${depositId}' AND event_type = 'refunded_elsewhere'`)).toBe('1')
    expect(depositStatus(depositId)).toBe('refunded_elsewhere')
  })

  it('R69: the refunded_elsewhere event cannot be updated or deleted by the API role', () => {
    const rid = restaurant()
    const { depositId } = refundFailedDeposit(rid)
    mark(depositId, rid)
    const where = `deposit_id = '${depositId}' AND event_type = 'refunded_elsewhere'`
    expect(error(asService(`UPDATE deposit_events SET actor_user_id = '${randomUUID()}' WHERE ${where}`))).toMatch(/permission denied|append-only/)
    expect(error(asService(`DELETE FROM deposit_events WHERE ${where}`))).toMatch(/permission denied/)
    // The table owner cannot rewrite it either (the append-only trigger).
    expect(error(`UPDATE deposit_events SET actor_user_id = '${randomUUID()}' WHERE ${where}`)).toMatch(/append-only/)
    expect(psql(`SELECT actor_user_id FROM deposit_events WHERE ${where}`)).toBe(STAFF)
  })

  it('a staff user is required; anon and authenticated cannot execute either new function', () => {
    const rid = restaurant()
    const { depositId, ref } = refundFailedDeposit(rid)
    expect(error(asService(`SELECT * FROM public.mark_booking_deposit_refunded_elsewhere('${depositId}', '${rid}', NULL)`))).toMatch(/staff user is required/)
    for (const role of ['anon', 'authenticated']) {
      expect(error(`SET ROLE ${role}; SELECT * FROM public.mark_booking_deposit_refunded_elsewhere('${depositId}', '${rid}', '${STAFF}')`)).toMatch(/permission denied/)
      expect(error(`SET ROLE ${role}; SELECT public.note_booking_deposit_refund_failure('${depositId}', '${ref}', 'other')`)).toMatch(/permission denied/)
    }
    expect(depositStatus(depositId)).toBe('refund_failed')
  })

  it('R70: failure_reason CHECK refuses another value and a reason on an attempt that is not failed', () => {
    const rid = restaurant()
    const failed = refundFailedDeposit(rid, '+85291230201')
    expect(error(`UPDATE booking_deposit_refund_attempts SET failure_reason = 'expired_or_canceled_card' WHERE deposit_id = '${failed.depositId}'`)).toMatch(
      /booking_deposit_refund_attempts_failure_reason/
    )
    const pending = paidDeposit(rid, '+85291230202')
    begin(rid, pending.depositId)
    recordRef(pending.depositId, 1, 're_pending_202')
    expect(error(`UPDATE booking_deposit_refund_attempts SET failure_reason = 'other' WHERE deposit_id = '${pending.depositId}'`)).toMatch(
      /booking_deposit_refund_attempts_failure_reason/
    )
    expect(attemptReason(pending.depositId)).toBe('NULL')
  })

  it('R70: note stores a failed attempt reason once; card_unavailable flags the deposit; a pending attempt, an unknown id or a bad code store nothing', () => {
    const rid = restaurant()
    const card = refundFailedDeposit(rid, '+85291230301')
    expect(note(card.depositId, card.ref, 'card_unavailable')).toBe('t')
    expect(attemptReason(card.depositId)).toBe('card_unavailable')
    expect(cardFlag(card.depositId)).toBe('t')
    // Once: failed is terminal, so a later read never changes it.
    expect(note(card.depositId, card.ref, 'other')).toBe('f')
    expect(attemptReason(card.depositId)).toBe('card_unavailable')

    const other = refundFailedDeposit(rid, '+85291230302')
    expect(note(other.depositId, other.ref, 'other')).toBe('t')
    expect(attemptReason(other.depositId)).toBe('other')
    expect(cardFlag(other.depositId)).toBe('f')
    expect(note(other.depositId, 're_never_recorded', 'card_unavailable')).toBe('f')
    expect(cardFlag(other.depositId)).toBe('f')

    const pending = paidDeposit(rid, '+85291230303')
    begin(rid, pending.depositId)
    recordRef(pending.depositId, 1, 're_pending_303')
    expect(note(pending.depositId, 're_pending_303', 'card_unavailable')).toBe('f')
    expect(attemptReason(pending.depositId)).toBe('NULL')
    expect(cardFlag(pending.depositId)).toBe('f')

    expect(error(asService(`SELECT public.note_booking_deposit_refund_failure('${other.depositId}', '${other.ref}', 'expired_or_canceled_card')`))).toMatch(
      /not allowed/
    )
  })

  it('refunded_elsewhere is terminal: a later refund webhook through finish changes nothing', () => {
    const rid = restaurant()
    const { depositId, ref } = refundFailedDeposit(rid)
    mark(depositId, rid)
    const evs = events(depositId)
    expect(finish(depositId, 'refunded', ref)).toBe('0')
    expect(depositStatus(depositId)).toBe('refunded_elsewhere')
    expect(events(depositId)).toBe(evs)
  })
})
