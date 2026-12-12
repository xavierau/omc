/**
 * DB INTEGRATION TEST for migration 102 (BOOK-022 review finding 1): confirming
 * a change request keeps the table. confirm_booking_change confirms the change
 * row with COALESCE(change.table_label, original.table_label) and cancels the
 * original. Gated behind `RUN_DB_TESTS=1`; `PGDATABASE` names a database with
 * every migration through 102 applied (a local Supabase stack works).
 *
 *   RUN_DB_TESTS=1 PGPORT=54322 PGUSER=postgres PGDATABASE=postgres \
 *     npx vitest run src/infrastructure/supabase/__tests__/book022-table-change.db.test.ts
 */
import { execFileSync } from 'node:child_process'
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'

const RUN = process.env.RUN_DB_TESTS === '1'
const d = RUN ? describe : describe.skip

const PG = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: process.env.PGPORT ?? '54322',
  user: process.env.PGUSER ?? 'postgres',
  password: process.env.PGPASSWORD ?? 'postgres',
  database: process.env.PGDATABASE ?? 'postgres',
}
const args = (sql: string) => ['-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', PG.database, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql]
const psql = (sql: string) => execFileSync('psql', args(sql), { env: { ...process.env, PGPASSWORD: PG.password }, encoding: 'utf8' }).trim()

const A = 'b0220000-0000-4000-8000-00000000000a'
const B = 'b0220000-0000-4000-8000-00000000000b'
const ORIG = 'b0220000-0000-4000-8000-0000000000f1'
const CHANGE = 'b0220000-0000-4000-8000-0000000000f2'
const STAFF = 'b0220000-0000-4000-8000-0000000000aa'

const insert = (id: string, opts: { status?: string; replaces?: string; table?: string; restaurant?: string; time?: string } = {}) =>
  psql(`INSERT INTO booking_requests (id, restaurant_id, phone, name, party_size, booking_date, booking_time, status, source, decided_at, replaces_booking_id, table_label)
     VALUES ('${id}', '${opts.restaurant ?? A}', '+85291234567', 'Chan', 4, current_date + 6, '${opts.time ?? '19:00'}',
       '${opts.status ?? 'pending'}', 'agent', ${opts.status === 'confirmed' ? 'now()' : 'NULL'},
       ${opts.replaces ? `'${opts.replaces}'` : 'NULL'}, ${opts.table ? `'${opts.table}'` : 'NULL'})`)
const row = (id: string) => psql(`SELECT status || '|' || coalesce(table_label, '-') FROM booking_requests WHERE id = '${id}'`)
const confirmChange = (id: string, restaurant = A) =>
  psql(`SELECT coalesce(table_label, '-') FROM confirm_booking_change('${id}', '${restaurant}', '${STAFF}', now())`)

const cleanup = () => psql(`DELETE FROM restaurants WHERE id IN ('${A}', '${B}')`)

d('migration 102 confirm_booking_change keeps the table (real Postgres)', () => {
  beforeAll(() => {
    cleanup()
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES
      ('${A}', 'B22 DB A', 'b22-db-a-102', '+85230000221'), ('${B}', 'B22 DB B', 'b22-db-b-102', '+85230000222')`)
  })
  afterAll(() => cleanup())
  beforeEach(() => psql(`DELETE FROM booking_requests WHERE restaurant_id IN ('${A}', '${B}')`))

  it('the confirmed change request takes the original\'s table; the original is cancelled', () => {
    insert(ORIG, { status: 'confirmed', table: 'T3' })
    insert(CHANGE, { replaces: ORIG, time: '20:00' })
    expect(row(CHANGE)).toBe('pending|-')
    expect(confirmChange(CHANGE)).toBe('T3')
    expect(row(CHANGE)).toBe('confirmed|T3')
    expect(row(ORIG)).toBe('cancelled|T3')
  })

  it('a table set on the change request itself is kept', () => {
    insert(ORIG, { status: 'confirmed', table: 'T3' })
    insert(CHANGE, { replaces: ORIG, table: 'Bar 2' })
    expect(confirmChange(CHANGE)).toBe('Bar 2')
    expect(row(CHANGE)).toBe('confirmed|Bar 2')
  })

  it('no table on either side stays none; the rest of 085 is unchanged', () => {
    insert(ORIG, { status: 'confirmed' })
    insert(CHANGE, { replaces: ORIG })
    expect(confirmChange(CHANGE)).toBe('-')
    expect(psql(`SELECT cancelled_by FROM booking_requests WHERE id = '${ORIG}'`)).toBe('change')
    // Another restaurant cannot confirm it, and nothing changes.
    psql(`DELETE FROM booking_requests WHERE restaurant_id = '${A}'`)
    insert(ORIG, { status: 'confirmed', table: 'T3' })
    insert(CHANGE, { replaces: ORIG })
    expect(confirmChange(CHANGE, B)).toBe('')
    expect(row(CHANGE)).toBe('pending|-')
    expect(row(ORIG)).toBe('confirmed|T3')
  })

  it('keeps 085\'s grants: service_role only', () => {
    const can = (role: string) =>
      psql(`SELECT has_function_privilege('${role}', 'public.confirm_booking_change(uuid, uuid, uuid, timestamptz)', 'EXECUTE')`)
    expect(can('service_role')).toBe('t')
    expect(can('anon')).toBe('f')
    expect(can('authenticated')).toBe('f')
  })
})
