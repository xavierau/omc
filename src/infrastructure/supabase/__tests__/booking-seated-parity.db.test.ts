/**
 * BOOK-019 (spec AC-1..AC-5): SQL/TS parity of the seated per-slot limit on a
 * real Postgres. The same fixtures go through migration 099's
 * `booking_room_refusal` (the authority under concurrent requests) and the
 * TS `roomFor` (every channel's early answer and the suggestions), with the
 * TS counts read through the real `booking_guest_counts`, and the refusals
 * must be identical: off-grid staff bookings, a stay crossing a meal boundary
 * and a stay reaching midnight included, with and without a dining time.
 *
 * BOOK-023 (migration 103): a change request's original is off the slot and
 * meal counts with 不限 too; the cases are at the end.
 *
 * Gated behind `RUN_DB_TESTS=1`. The scratch database (every migration
 * 001..103, storage stubs; never DEV or prod) comes from
 * .claude-workspace/artifacts/evidence/2026-12-02-book-019/scratch-db.sh
 * (or the book-023 copy beside it, own container and port):
 *
 *   .claude-workspace/artifacts/evidence/2026-12-02-book-019/scratch-db.sh up
 *   RUN_DB_TESTS=1 PGPORT=55519 npx vitest run src/infrastructure/supabase/__tests__/booking-seated-parity.db.test.ts
 *   .claude-workspace/artifacts/evidence/2026-12-02-book-019/scratch-db.sh down
 *
 * Each test's rows belong to a restaurant it creates and deletes.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, afterEach } from 'vitest'
import fc from 'fast-check'
import { EMPTY_BOOKING_HOURS, type BookingHours, type TableMinutes } from '@/domain/value-objects/booking-hours'
import { roomCheckFor, roomFor, roomWithoutReplaced, type GuestCounts, type ReplacedSlot, type RoomRefusal } from '@/domain/services/booking-room'

const RUN = process.env.RUN_DB_TESTS === '1'
const d = RUN ? describe : describe.skip

const PG = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: process.env.PGPORT ?? '55519',
  user: process.env.PGUSER ?? 'postgres',
  password: process.env.PGPASSWORD ?? 'postgres',
  database: process.env.PGDATABASE ?? 'postgres',
}
const args = (sql: string) => ['-X', '-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', PG.database, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql]
const psql = (sql: string) => execFileSync('psql', args(sql), { env: { ...process.env, PGPASSWORD: PG.password }, encoding: 'utf8' }).trim()
function error(sql: string): string {
  try {
    execFileSync('psql', args(sql), { env: { ...process.env, PGPASSWORD: PG.password }, encoding: 'utf8', stdio: 'pipe' })
    return ''
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err)
  }
}
const asService = (sql: string) => `SET ROLE service_role; ${sql}`

const DAY = '2026-12-05'
const created: string[] = []
function restaurant(): string {
  const id = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${id}', 'BOOK-019 parity', 'book019-${id}', '+85230000000')`)
  created.push(id)
  return id
}
afterEach(() => {
  for (const id of created.splice(0)) psql(`DELETE FROM restaurants WHERE id = '${id}'`)
})

type Status = 'pending' | 'confirmed' | 'declined'
interface Seed { time: string; party: number; status?: Status }

function seed(rid: string, rows: Seed[]) {
  if (rows.length === 0) return
  const values = rows.map(({ time, party, status = 'confirmed' }) => {
    const decided = status === 'pending' ? 'NULL' : 'now()'
    return `('${rid}', '+85290000000', 'seed', ${party}, '${DAY}', '${time}', 'staff', '${status}', ${decided})`
  })
  psql(
    `INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, source, status, decided_at) VALUES ${values.join(', ')}`
  )
}

// Supper 00:00-01:00, lunch 11:00-15:00, dinner 16:00-23:45 every day: a stay crosses lunch → dinner and reaches 24:00.
const periods = [
  { label: '宵夜', first: '00:00', last: '01:00' },
  { label: '午市', first: '11:00', last: '15:00' },
  { label: '晚市', first: '16:00', last: '23:45' },
]
const hoursWith = (perSlot: number | null, perMeal: number | null, tableMinutes: TableMinutes | null): BookingHours => ({
  ...EMPTY_BOOKING_HOURS,
  scheduleEnabled: true,
  weekly: { mon: periods, tue: periods, wed: periods, thu: periods, fri: periods, sat: periods, sun: periods },
  intervalMinutes: 15,
  aheadDays: 90,
  tableMinutes,
  limits: { perSlot, perMeal },
})

interface Ask { time: string; party: number }

/** Every request through 099's booking_room_refusal in ONE query, in order (`exclude` = a replaced booking's id). */
function sqlRefusals(rid: string, hours: BookingHours, asks: Ask[], exclude: string | null = null): Array<RoomRefusal | null> {
  const rows = asks.map(({ time, party }, i) => {
    const c = roomCheckFor(hours, DAY, time)
    const q = (v: string | number | null) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v}'`)
    return `(${i}, ${q(time)}::time, ${party}, ${q(c.periodKey)}, ${q(c.periodFirst)}::time, ${q(c.periodLast)}::time, ` +
      `${q(c.perSlot)}::int, ${q(c.perMeal)}::int, ${q(c.tableMinutes)}::int)`
  })
  const out = psql(
    asService(
      `SELECT coalesce(jsonb_agg(public.booking_room_refusal('${rid}', '${DAY}', a.t, a.p, a.k, a.f, a.l, a.s, a.m, a.d, ` +
        `${exclude ? `'${exclude}'::uuid` : 'NULL::uuid'}) ORDER BY a.i), '[]') ` +
        `FROM (VALUES ${rows.join(', ')}) AS a(i, t, p, k, f, l, s, m, d)`
    )
  )
  return JSON.parse(out) as Array<RoomRefusal | null>
}

/** The same requests through the TS rule, on counts read by the real booking_guest_counts. */
function tsRefusals(rid: string, hours: BookingHours, asks: Ask[], replaced: ReplacedSlot | null = null): Array<RoomRefusal | null> {
  const counts = JSON.parse(psql(asService(`SELECT public.booking_guest_counts('${rid}', '${DAY}', '${DAY}')`))) as GuestCounts
  const room = roomWithoutReplaced({ counts, stops: [] }, replaced)
  return asks.map(({ time, party }) => roomFor(hours, { date: DAY, time, partySize: party }, room))
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const grid = (from: string, to: string, step = 15): string[] => {
  const out: string[] = []
  const at = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  for (let m = at(from); m <= at(to); m += step) out.push(hhmm(m))
  return out
}
const asksAt = (times: string[], parties: number[]): Ask[] => times.flatMap((time) => parties.map((party) => ({ time, party })))

/** Key-order independent (jsonb orders keys by length, then bytes). */
const canon = (r: RoomRefusal | null) => (r === null ? 'null' : JSON.stringify(Object.fromEntries(Object.entries(r).sort())))

function expectParity(
  rid: string, hours: BookingHours, asks: Ask[], replaced: { id: string; slot: ReplacedSlot } | null = null
): Array<RoomRefusal | null> {
  const sql = sqlRefusals(rid, hours, asks, replaced?.id ?? null)
  const ts = tsRefusals(rid, hours, asks, replaced?.slot ?? null)
  const diff = asks.map((a, i) => ({ ...a, sql: sql[i], ts: ts[i] })).filter((r) => canon(r.sql) !== canon(r.ts))
  expect(diff).toEqual([])
  return sql
}

const ALL_DAY = [...grid('00:00', '01:00'), ...grid('11:00', '15:00'), ...grid('16:00', '23:45')]

d('BOOK-019 migration 099: SQL/TS parity of the seated slot limit', () => {
  it('the owner walk (d=90, perSlot 8; 12:00×4, 12:30×4): 13:00 is full for 2, 13:30 fits; parity on every slot', () => {
    const rid = restaurant()
    seed(rid, [{ time: '12:00', party: 4 }, { time: '12:30', party: 4 }])
    const hours = hoursWith(8, null, 90)
    const refusals = expectParity(rid, hours, asksAt(ALL_DAY, [1, 2, 4, 5]))
    const at = (time: string, party: number) => refusals[asksAt(ALL_DAY, [1, 2, 4, 5]).findIndex((a) => a.time === time && a.party === party)]
    expect(at('13:00', 2)).toEqual({ kind: 'full', scope: 'slot', guests: 8, limit: 8 })
    expect(at('13:30', 2)).toBeNull()
    expect(at('11:30', 1)).toEqual({ kind: 'full', scope: 'slot', guests: 8, limit: 8 })
    expect(at('11:00', 4)).toBeNull()
  })

  it('AC-3: without a dining time the slot limit is the exact-time sum (as 097)', () => {
    const rid = restaurant()
    seed(rid, [{ time: '12:00', party: 4 }, { time: '12:30', party: 4 }])
    const refusals = expectParity(rid, hoursWith(8, null, null), asksAt(['12:00', '12:15', '12:30', '13:00'], [4, 5]))
    const full4 = { kind: 'full', scope: 'slot', guests: 4, limit: 8 }
    // 12:00/4, 12:00/5, 12:15/4, 12:15/5, 12:30/4, 12:30/5, 13:00/4, 13:00/5
    expect(refusals).toEqual([null, full4, null, null, null, full4, null, null])
  })

  it('off-grid staff bookings count at their own times; declined rows never count', () => {
    const rid = restaurant()
    seed(rid, [
      { time: '12:10', party: 6 }, { time: '13:05', party: 3, status: 'pending' }, { time: '13:20', party: 9, status: 'declined' },
    ])
    const refusals = expectParity(rid, hoursWith(10, null, 90), asksAt(ALL_DAY, [1, 2, 3, 4, 5]))
    expect(refusals.some((r) => r !== null)).toBe(true)
  })

  it('a stay crossing lunch → dinner, with the meal limit too (d=120: a 14:30 table counts at 16:00)', () => {
    const rid = restaurant()
    seed(rid, [{ time: '14:30', party: 5 }, { time: '16:15', party: 4 }, { time: '15:00', party: 2 }])
    const refusals = expectParity(rid, hoursWith(9, 12, 120), asksAt(ALL_DAY, [1, 3, 4, 6]))
    const asks = asksAt(ALL_DAY, [1, 3, 4, 6])
    // 16:00 for 3: at 16:15 the lunch tables (14:30×5, 15:00×2) are still seated beside 16:15×4 → 11.
    expect(refusals[asks.findIndex((a) => a.time === '16:00' && a.party === 3)]).toEqual({ kind: 'full', scope: 'slot', guests: 11, limit: 9 })
    // 16:45 for 1: 14:30 has left; 15:00×2 and 16:15×4 → 6 seated, fits the slot; the meal (dinner 4) fits too.
    expect(refusals[asks.findIndex((a) => a.time === '16:45' && a.party === 1)]).toBeNull()
  })

  it('a stay reaching midnight ends at 24:00 and never wraps to 00:00 of the same date (d=180)', () => {
    const rid = restaurant()
    seed(rid, [{ time: '22:30', party: 6 }, { time: '23:30', party: 3 }, { time: '00:15', party: 2 }])
    const refusals = expectParity(rid, hoursWith(8, null, 180), asksAt(ALL_DAY, [1, 2, 3]))
    const asks = asksAt(ALL_DAY, [1, 2, 3])
    expect(refusals[asks.findIndex((a) => a.time === '00:00' && a.party === 3)]).toBeNull()
    expect(refusals[asks.findIndex((a) => a.time === '23:45' && a.party === 1)]).toEqual({ kind: 'full', scope: 'slot', guests: 9, limit: 8 })
  })

  it('a change request: its original is off the count (SQL id = TS slot), with a dining time and (BOOK-023) with 不限', () => {
    const rid = restaurant()
    seed(rid, [{ time: '12:00', party: 4 }])
    const original = psql(
      `INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, source, status, decided_at)
       VALUES ('${rid}', '+85290000009', 'original', 4, '${DAY}', '12:30', 'chat', 'confirmed', now()) RETURNING id`
    ).split('\n')[0]
    const replaced = { id: original, slot: { date: DAY, time: '12:30', partySize: 4, status: 'confirmed' as const } }
    const asks = asksAt(ALL_DAY, [1, 4, 5])
    const seated = expectParity(rid, hoursWith(8, null, 90), asks, replaced)
    // Moving the 12:30 table of 4 to 13:00 for 4: only 12:00×4 is still seated → fits (without the exclusion: 8 + 4 > 8).
    expect(seated[asks.findIndex((a) => a.time === '13:00' && a.party === 4)]).toBeNull()
    expect(sqlRefusals(rid, hoursWith(8, null, 90), [{ time: '13:00', party: 4 }])[0]).toEqual({ kind: 'full', scope: 'slot', guests: 8, limit: 8 })
    // 不限 (BOOK-023, migration 103): a same-time change no longer counts its original; a new party still does.
    const exact = expectParity(rid, hoursWith(8, null, null), asks, replaced)
    expect(exact[asks.findIndex((a) => a.time === '12:30' && a.party === 5)]).toBeNull()
    expect(sqlRefusals(rid, hoursWith(8, null, null), [{ time: '12:30', party: 5 }])[0]).toEqual({ kind: 'full', scope: 'slot', guests: 4, limit: 8 })
  })

  it('random days: SQL and TS agree on every slot and party size, every dining time and none', () => {
    const minute = fc.integer({ min: 0, max: 24 * 60 - 1 })
    const day = fc.array(
      fc.record({ m: minute, party: fc.integer({ min: 1, max: 8 }), status: fc.constantFrom<Status>('pending', 'confirmed', 'declined') }),
      { maxLength: 14 }
    )
    fc.assert(
      fc.property(
        day,
        fc.constantFrom<TableMinutes | null>(null, 90, 120, 150, 180),
        fc.integer({ min: 4, max: 20 }),
        fc.option(fc.integer({ min: 8, max: 40 })),
        (rows, tableMinutes, perSlot, perMeal) => {
          const rid = restaurant()
          seed(rid, rows.map((r) => ({ time: hhmm(r.m), party: r.party, status: r.status })))
          const offGrid = rows.map((r) => hhmm(r.m))
          expectParity(rid, hoursWith(perSlot, perMeal, tableMinutes), asksAt([...ALL_DAY, ...offGrid], [1, 3, 6]))
          psql(`DELETE FROM restaurants WHERE id = '${created.pop()}'`)
        }
      ),
      { numRuns: 40 }
    )
  }, 120_000)
})

d('BOOK-019 migration 099: the callers pass the dining time, atomically', () => {
  const row = (rid: string, name: string, time: string, party: number) =>
    JSON.stringify({ restaurant_id: rid, member_id: null, phone: '+85291234567', name, party_size: party, booking_date: DAY, booking_time: time, notes: null, source: 'agent', campaign_id: null, token: null })

  it('insert_booking_request_if_room with p_table_minutes refuses 13:00 for 2 and inserts 13:30; without it, 097 behaviour', () => {
    const rid = restaurant()
    seed(rid, [{ time: '12:00', party: 4 }, { time: '12:30', party: 4 }])
    const call = (name: string, time: string, d: string) =>
      `SELECT public.insert_booking_request_if_room(p_row => '${row(rid, name, time, 2)}'::jsonb, p_period_key => '午市', p_period_first => '11:00', ` +
      `p_period_last => '15:00', p_slot_limit => 8, p_meal_limit => NULL${d})`
    expect(JSON.parse(psql(asService(call('a', '13:00', ', p_table_minutes => 90'))))).toEqual({
      ok: false, refusal: { kind: 'full', scope: 'slot', guests: 8, limit: 8 },
    })
    expect(JSON.parse(psql(asService(call('b', '13:30', ', p_table_minutes => 90')))).ok).toBe(true)
    // An app without BOOK-019 (named args, no p_table_minutes): exact-time counting, so 13:00 fits.
    expect(JSON.parse(psql(asService(call('c', '13:00', '')))).ok).toBe(true)
  })

  it('insert_booking_request_if_room leaves the row\'s replaces_booking_id out of the seated count', () => {
    const rid = restaurant()
    seed(rid, [{ time: '12:00', party: 4 }])
    const original = psql(
      `INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, source, status, decided_at)
       VALUES ('${rid}', '+85291234567', 'original', 4, '${DAY}', '12:30', 'agent', 'confirmed', now()) RETURNING id`
    ).split('\n')[0]
    const change = JSON.stringify({ ...JSON.parse(row(rid, 'change', '13:00', 4)), replaces_booking_id: original })
    const call = (r: string) =>
      `SELECT public.insert_booking_request_if_room(p_row => '${r}'::jsonb, p_period_key => '午市', p_period_first => '11:00', ` +
      `p_period_last => '15:00', p_slot_limit => 8, p_meal_limit => NULL, p_table_minutes => 90)`
    expect(JSON.parse(psql(asService(call(row(rid, 'new', '13:00', 4))))).refusal).toEqual({ kind: 'full', scope: 'slot', guests: 8, limit: 8 })
    expect(JSON.parse(psql(asService(call(change)))).ok).toBe(true)
  })

  it('promote_agent_booking_with_room reads table_minutes from the candidate room JSON', () => {
    const rid = restaurant()
    seed(rid, [{ time: '12:00', party: 4 }, { time: '12:30', party: 4 }])
    const phone = '+85291112222'
    const add = (time: string, code: string) =>
      psql(
        `INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, source, status, confirm_code, verify_expires_at)
         VALUES ('${rid}', '${phone}', 'pap', 2, '${DAY}', '${time}', 'agent', 'unverified', '${code}', now() + interval '30 minutes') RETURNING id`
      ).split('\n')[0]
    const full = add('13:00', 'K7PX3M')
    const fits = add('13:30', 'Q2W3E4')
    const room = (id: string) => `"${id}": {"period_key": "午市", "period_first": "11:00", "period_last": "15:00", "slot_limit": 8, "meal_limit": null, "table_minutes": 90}`
    const rows = psql(
      asService(
        `SELECT id || ':' || status || ':' || coalesce(decline_reason, '') FROM public.promote_agent_booking_with_room(` +
          `'${rid}', '${phone}', ARRAY['K7PX3M', 'Q2W3E4'], 'wamid.1', now(), 3, '{${room(full)}, ${room(fits)}}'::jsonb)`
      )
    ).split('\n')
    expect(rows.sort()).toEqual([`${full}:declined:full`, `${fits}:pending:`].sort())
  })

  it('promote_agent_booking_to_deposit reads table_minutes from p_room (full → declined)', () => {
    const rid = restaurant()
    seed(rid, [{ time: '12:00', party: 4 }, { time: '12:30', party: 4 }])
    const phone = '+85291113333'
    const id = psql(
      `INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, source, status, confirm_code, verify_expires_at)
       VALUES ('${rid}', '${phone}', 'pap', 2, '${DAY}', '13:00', 'agent', 'unverified', 'K7PX3M', now() + interval '30 minutes') RETURNING id`
    ).split('\n')[0]
    const roomJson = `{"period_key": "午市", "period_first": "11:00", "period_last": "15:00", "slot_limit": 8, "meal_limit": null, "table_minutes": 90}`
    const deposit = JSON.stringify({ id: randomUUID(), provider_code: 'stripe', account_id: randomUUID(), provider_account_id: 'acct_x', amount_minor: 10000, currency: 'HKD', hold_expires_at: '2026-12-06T00:00:00Z', link_token_hash: 'h' })
    const out = JSON.parse(psql(asService(
      `SELECT public.promote_agent_booking_to_deposit('${rid}', '${phone}', '${id}', ARRAY['K7PX3M'], 'wamid.2', now(), 3, '${roomJson}'::jsonb, '${deposit}'::jsonb)`
    )))
    expect(out).toMatchObject({ ok: false, refusal: { kind: 'full', scope: 'slot', guests: 8, limit: 8 }, row: { status: 'declined', decline_reason: 'full' } })
  })

  it('grants: only service_role executes the redefined functions; the 9-arg forms are gone', () => {
    const rid = randomUUID()
    const fns = [
      `SELECT public.booking_room_refusal('${rid}', '${DAY}', '19:00', 1, NULL, NULL, NULL, 8, NULL, 90, NULL)`,
      `SELECT public.insert_booking_request_if_room('${row(rid, 'x', '19:00', 1)}'::jsonb, NULL, NULL, NULL, 8, NULL, 'pending', NULL, NULL, 90)`,
    ]
    for (const role of ['anon', 'authenticated']) for (const fn of fns) expect(error(`SET ROLE ${role}; ${fn}`)).toContain('permission denied for function')
    const forms = psql(
      `SELECT string_agg(p.proname || '/' || p.pronargs, ',' ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('booking_room_refusal', 'insert_booking_request_if_room')`
    )
    expect(forms).toBe('booking_room_refusal/11,insert_booking_request_if_room/10')
    expect(error(asService(`SELECT public.booking_room_refusal('${rid}', '${DAY}', '19:00', 1, NULL, NULL, NULL, 8, NULL, 0, NULL)`))).toContain(
      'table minutes must be positive'
    )
  })
})

d('BOOK-023 migration 103: a change request does not count its own original (不限 too)', () => {
  /** A counted booking on DAY, returning its id (the original a change request replaces). */
  const original = (rid: string, time: string, party: number, status: 'pending' | 'confirmed' = 'confirmed') =>
    psql(
      `INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, source, status, decided_at)
       VALUES ('${rid}', '+85290000009', 'original', ${party}, '${DAY}', '${time}', 'chat', '${status}', ${status === 'pending' ? 'NULL' : 'now()'}) RETURNING id`
    ).split('\n')[0]
  const replacing = (id: string, time: string, party: number, status: 'pending' | 'confirmed' = 'confirmed') =>
    ({ id, slot: { date: DAY, time, partySize: party, status } })

  it('不限, slot limit 20: confirmed 18:00×10 changed to 18:00×12 fits; a NEW party of 12 at 18:00 is still full', () => {
    const rid = restaurant()
    const id = original(rid, '18:00', 10)
    const hours = hoursWith(20, null, null)
    const change = expectParity(rid, hours, asksAt(ALL_DAY, [1, 10, 12, 20, 21]), replacing(id, '18:00', 10))
    const asks = asksAt(ALL_DAY, [1, 10, 12, 20, 21])
    expect(change[asks.findIndex((a) => a.time === '18:00' && a.party === 12)]).toBeNull()
    expect(change[asks.findIndex((a) => a.time === '18:00' && a.party === 21)]).toEqual({ kind: 'full', scope: 'slot', guests: 0, limit: 20 })
    const fresh = expectParity(rid, hours, [{ time: '18:00', party: 12 }])
    expect(fresh[0]).toEqual({ kind: 'full', scope: 'slot', guests: 10, limit: 20 })
  })

  it('不限, meal limit 20: 18:00×10 changed to 18:00×12 or 19:00×12 fits; a NEW party of 12 is still full', () => {
    const rid = restaurant()
    const id = original(rid, '18:00', 10)
    const hours = hoursWith(null, 20, null)
    const asks = asksAt(['18:00', '19:00'], [12])
    expect(expectParity(rid, hours, asks, replacing(id, '18:00', 10))).toEqual([null, null])
    const full = { kind: 'full', scope: 'meal', guests: 10, limit: 20 }
    expect(expectParity(rid, hours, asks)).toEqual([full, full])
  })

  it('不限: every other booking still counts (original 18:00×10 + 8 others; slot 20)', () => {
    const rid = restaurant()
    seed(rid, [{ time: '18:00', party: 5 }, { time: '18:00', party: 3, status: 'pending' }, { time: '18:00', party: 9, status: 'declined' }])
    const id = original(rid, '18:00', 10)
    const refusals = expectParity(rid, hoursWith(20, 30, null), asksAt(['18:00'], [12, 13]), replacing(id, '18:00', 10))
    expect(refusals).toEqual([null, { kind: 'full', scope: 'slot', guests: 8, limit: 20 }])
  })

  it('with a dining time and a meal limit, the meal sum leaves the original out too (TS did since 099)', () => {
    const rid = restaurant()
    seed(rid, [{ time: '17:00', party: 6 }])
    const id = original(rid, '18:00', 10)
    const hours = hoursWith(null, 20, 90)
    const asks = asksAt(['18:00', '19:30'], [12, 15])
    // Meal 晚市: 6 others + the change; 6 + 12 fits, 6 + 15 does not.
    const full = { kind: 'full', scope: 'meal', guests: 6, limit: 20 }
    expect(expectParity(rid, hours, asks, replacing(id, '18:00', 10))).toEqual([null, full, null, full])
  })

  it('insert_booking_request_if_room under 不限 leaves the row\'s replaces_booking_id out; a new row is refused', () => {
    const rid = restaurant()
    const id = original(rid, '18:00', 10)
    const row = (extra: Record<string, unknown>) =>
      JSON.stringify({ restaurant_id: rid, member_id: null, phone: '+85291234567', name: 'x', party_size: 12, booking_date: DAY, booking_time: '18:00', notes: null, source: 'agent', campaign_id: null, token: null, ...extra })
    const call = (r: string) =>
      `SELECT public.insert_booking_request_if_room(p_row => '${r}'::jsonb, p_period_key => '晚市', p_period_first => '16:00', ` +
      `p_period_last => '23:45', p_slot_limit => 20, p_meal_limit => 20)`
    expect(JSON.parse(psql(asService(call(row({})))))).toEqual({ ok: false, refusal: { kind: 'full', scope: 'slot', guests: 10, limit: 20 } })
    expect(JSON.parse(psql(asService(call(row({ replaces_booking_id: id }))))).ok).toBe(true)
  })

  it('promote_agent_booking_with_room under 不限 passes the candidate\'s replaces_booking_id', () => {
    const rid = restaurant()
    const id = original(rid, '18:00', 10)
    const phone = '+85291114444'
    const add = (code: string, replaces: string | null) =>
      psql(
        `INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, source, status, confirm_code, verify_expires_at, replaces_booking_id)
         VALUES ('${rid}', '${phone}', 'pap', 12, '${DAY}', '18:00', 'agent', 'unverified', '${code}', now() + interval '30 minutes', ${replaces ? `'${replaces}'` : 'NULL'}) RETURNING id`
      ).split('\n')[0]
    const change = add('K7PX3M', id)
    const room = `{"period_key": "晚市", "period_first": "16:00", "period_last": "23:45", "slot_limit": 20, "meal_limit": null, "table_minutes": null}`
    const rows = psql(
      asService(
        `SELECT status || ':' || coalesce(decline_reason, '') FROM public.promote_agent_booking_with_room(` +
          `'${rid}', '${phone}', ARRAY['K7PX3M'], 'wamid.3', now(), 3, '{"${change}": ${room}}'::jsonb)`
      )
    )
    expect(rows).toBe('pending:')
  })

  it('random days with a change request: SQL and TS agree on every slot and party size, every dining time and none', () => {
    const minute = fc.integer({ min: 0, max: 24 * 60 - 1 })
    const day = fc.array(
      fc.record({ m: minute, party: fc.integer({ min: 1, max: 8 }), status: fc.constantFrom<Status>('pending', 'confirmed', 'declined') }),
      { maxLength: 12 }
    )
    fc.assert(
      fc.property(
        day,
        fc.record({ m: minute, party: fc.integer({ min: 1, max: 12 }), status: fc.constantFrom<'pending' | 'confirmed'>('pending', 'confirmed') }),
        fc.constantFrom<TableMinutes | null>(null, 90, 120, 150, 180),
        fc.integer({ min: 4, max: 20 }),
        fc.option(fc.integer({ min: 8, max: 40 })),
        (rows, orig, tableMinutes, perSlot, perMeal) => {
          const rid = restaurant()
          seed(rid, rows.map((r) => ({ time: hhmm(r.m), party: r.party, status: r.status })))
          const id = original(rid, hhmm(orig.m), orig.party, orig.status)
          const times = [...ALL_DAY, ...rows.map((r) => hhmm(r.m)), hhmm(orig.m)]
          expectParity(rid, hoursWith(perSlot, perMeal, tableMinutes), asksAt(times, [1, 3, 6, 12]), replacing(id, hhmm(orig.m), orig.party, orig.status))
          psql(`DELETE FROM restaurants WHERE id = '${created.pop()}'`)
        }
      ),
      { numRuns: 40 }
    )
  }, 180_000)
})
