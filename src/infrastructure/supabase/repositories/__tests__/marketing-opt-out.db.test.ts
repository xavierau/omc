/**
 * WAQ-019 (#292) DB INTEGRATION TESTS for migration 117: marketing_opted_out_phones and the
 * extended consent_partner_guard, on a real Postgres.
 *
 *   RUN_DB_TESTS=1 PGPORT=<db port> \
 *     npx vitest run src/infrastructure/supabase/repositories/__tests__/marketing-opt-out.db.test.ts
 *
 * Fake data only; cleanup deletes only the restaurants this run created.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, afterAll } from 'vitest'

const RUN = process.env.RUN_DB_TESTS === '1'
const d = RUN ? describe : describe.skip
const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], {
    env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

const created: string[] = []
afterAll(() => {
  if (!RUN) return
  for (const id of created.splice(0)) {
    psql(`DELETE FROM consent_records WHERE restaurant_id = '${id}'; DELETE FROM import_batch WHERE restaurant_id = '${id}';
          DELETE FROM members WHERE restaurant_id = '${id}'; DELETE FROM restaurants WHERE id = '${id}'`)
  }
})

function tenant() {
  const rid = randomUUID(), batch = randomUUID()
  created.push(rid)
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'WAQ-019', 'waq019-${rid}', '+85230000019');
        INSERT INTO import_batch (id, restaurant_id, source, date_range_start, date_range_end, consent_text_shown, consent_channel, row_count)
        VALUES ('${batch}', '${rid}', 'paper list', '2024-01-01', '2024-12-31', 'I agree to receive offers by WhatsApp', 'generic', 0)`)
  return { rid, batch }
}

const consent = (rid: string, phone: string, status: string, source: string, capturedAt: string, batch?: string) =>
  `INSERT INTO consent_records (restaurant_id, phone_e164, category, status, source, captured_at, import_batch_id)
   VALUES ('${rid}', '${phone}', 'marketing', '${status}', '${source}', '${capturedAt}', ${batch ? `'${batch}'` : 'NULL'})`
const optedOut = (rid: string, phones: string[]) =>
  psql(`SET ROLE service_role; SELECT array_to_string(public.marketing_opted_out_phones('${rid}', ARRAY[${phones.map((p) => `'${p}'`).join(',')}]::text[]), ',')`)
const stop = (rid: string, phone: string) => {
  psql(consent(rid, phone, 'opted_in', 'whatsapp_optin_keyword', '2026-01-01T00:00:00Z'))
  psql(`UPDATE consent_records SET status = 'opted_out', revoked_at = now() WHERE restaurant_id = '${rid}' AND phone_e164 = '${phone}'`)
}

d('WAQ-019: migration 117 opted-out lookup + import guard', () => {
  it('reports only the phones whose LATEST marketing row is opted_out', () => {
    const { rid } = tenant()
    stop(rid, '+85291110001')
    psql(consent(rid, '+85291110002', 'opted_in', 'whatsapp_optin_keyword', '2026-01-01T00:00:00Z'))
    expect(optedOut(rid, ['+85291110001', '+85291110002', '+85291110009'])).toBe('+85291110001')
  })

  it('STOP then START (a newer opted_in row) -> no longer opted out', () => {
    const { rid } = tenant()
    stop(rid, '+85291110003')
    psql(consent(rid, '+85291110003', 'opted_in', 'whatsapp_start_keyword', '2026-02-01T00:00:00Z'))
    expect(optedOut(rid, ['+85291110003'])).toBe('')
  })

  it('is scoped to the restaurant: an opt-out at another restaurant does not count', () => {
    const a = tenant(), b = tenant()
    stop(a.rid, '+85291110004')
    expect(optedOut(b.rid, ['+85291110004'])).toBe('')
  })

  it('the guard refuses an import grant over opted_out, every time (re-import), and writes nothing', () => {
    const { rid, batch } = tenant()
    stop(rid, '+85291110005')
    for (let i = 0; i < 2; i++) {
      expect(() => psql(consent(rid, '+85291110005', 'opted_in', 'paper list', '2024-12-31T00:00:00Z', batch))).toThrow(/consent_opted_out_absorbing/)
    }
    expect(psql(`SELECT count(*) FROM consent_records WHERE import_batch_id = '${batch}'`)).toBe('0')
  })

  it('the guard lets the member\'s own START over opted_out through, and an import for a phone with no opt-out', () => {
    const { rid, batch } = tenant()
    stop(rid, '+85291110006')
    psql(consent(rid, '+85291110006', 'opted_in', 'whatsapp_start_keyword', '2026-02-01T00:00:00Z'))
    psql(consent(rid, '+85291110007', 'opted_in', 'paper list', '2024-12-31T00:00:00Z', batch))
    expect(psql(`SELECT count(*) FROM consent_records WHERE restaurant_id = '${rid}' AND status = 'opted_in'`)).toBe('2')
  })

  it('anon and authenticated cannot call the lookup', () => {
    for (const role of ['anon', 'authenticated']) {
      expect(() => psql(`SET ROLE ${role}; SELECT public.marketing_opted_out_phones(gen_random_uuid(), ARRAY['+85291110001'])`)).toThrow(/permission denied/)
    }
  })
})
