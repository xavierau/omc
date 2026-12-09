/**
 * DB INTEGRATION TESTS for migration 108 (EATS-005; threat R1, R6; spec AC-2, AC-5).
 *
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/application/__tests__/stamp-reward-retry.db.test.ts
 *
 * Every write here runs in a transaction that is rolled back; fake data only.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { describe, it, expect } from 'vitest'

const RUN = process.env.RUN_DB_TESTS === '1'
const d = (name: string, fn: () => void) => (RUN ? describe(name, { timeout: 60_000 }, fn) : describe.skip(name, fn))

const MIGRATION = path.resolve(__dirname, '../../../supabase/migrations/108_stamp_card_reward_issue.sql')
const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
/** One psql session running `steps` in order ({ file } = a script, string = SQL); ON_ERROR_STOP. */
const session = (steps: Array<string | { file: string }>) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtA', ...steps.flatMap((s) => (typeof s === 'string' ? ['-c', s] : ['-f', s.file]))],
    { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A fake restaurant, member, reward, campaign and one completed card with no marker (as before 108). */
function seed() {
  const rid = randomUUID(), mid = randomUUID(), rw = randomUUID(), cid = randomUUID(), card = randomUUID()
  const sql = `INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-005', 'eats005-db-${rid}', '+85230000000');
    INSERT INTO members (id, restaurant_id, phone, name, points_balance) VALUES ('${mid}', '${rid}', '+8525${mid.slice(0, 7).replace(/\D/g, '1')}', 'Diner', 0);
    INSERT INTO rewards (id, restaurant_id, name, points_cost, discount_type, discount_value) VALUES ('${rw}', '${rid}', 'Free coffee', 0, 'fixed_amount', 30);
    INSERT INTO stamp_campaigns (id, restaurant_id, name, stamps_required, reward_id, status) VALUES ('${cid}', '${rid}', 'Coffee card', 2, '${rw}', 'active');
    INSERT INTO member_stamp_cards (id, restaurant_id, member_id, campaign_id, stamps_count, stamps_required, reward_id, status, completed_at)
      VALUES ('${card}', '${rid}', '${mid}', '${cid}', 2, 2, '${rw}', 'completed', now() - interval '3 days');`
  return { rid, mid, card, sql }
}
const coupon = (s: { rid: string; mid: string; card: string }, code: string) =>
  `INSERT INTO coupons (restaurant_id, type, code, status, member_id, max_uses, is_active, stamp_card_id)
   VALUES ('${s.rid}', 'reward', '${code}', 'active', '${s.mid}', 1, true, '${s.card}')`

d('migration 108: stamp card reward issue marker', () => {
  it('AC-5: applies twice in one rolled-back transaction', () => {
    expect(session(['BEGIN', { file: MIGRATION }, { file: MIGRATION }, "SELECT 'twice ok'", 'ROLLBACK'])).toContain('twice ok')
  })

  it('AC-5 (R6): a card completed before 108 is backfilled issued and is not in the reconcile\'s scan', () => {
    const s = seed()
    const out = session(['BEGIN', s.sql, { file: MIGRATION },
      `SELECT 'issued=' || (reward_issued_at IS NOT NULL) FROM member_stamp_cards WHERE id = '${s.card}'`,
      `SELECT 'pending=' || count(*) FROM member_stamp_cards WHERE id = '${s.card}' AND status = 'completed' AND reward_issued_at IS NULL AND reward_failed_at IS NULL`,
      'ROLLBACK'])
    expect(out).toContain('issued=true')
    expect(out).toContain('pending=0')
  })

  it('AC-5 (R6): a coupon for a backfilled card is refused as already issued', () => {
    const s = seed()
    expect(() => session(['BEGIN', s.sql, `UPDATE member_stamp_cards SET reward_issued_at = now() WHERE id = '${s.card}'`,
      coupon(s, `T5-${s.card.slice(0, 8)}`), 'ROLLBACK'])).toThrow(/already issued/)
  })

  it('AC-2 (R1): a second coupon for one card -> unique violation; the first marks the card issued', () => {
    const s = seed()
    const first = session(['BEGIN', s.sql, coupon(s, `T1-${s.card.slice(0, 8)}`),
      `SELECT 'linked=' || (reward_coupon_id = (SELECT id FROM coupons WHERE stamp_card_id = '${s.card}')) FROM member_stamp_cards WHERE id = '${s.card}'`, 'ROLLBACK'])
    expect(first).toContain('linked=true')
    expect(() => session(['BEGIN', s.sql, coupon(s, `T1-${s.card.slice(0, 8)}`), coupon(s, `T2-${s.card.slice(0, 8)}`), 'ROLLBACK']))
      .toThrow(/uq_coupons_stamp_card|already issued/)
  })

  it('R2: a coupon whose member is not the card\'s is refused', () => {
    const s = seed()
    const other = randomUUID()
    expect(() => session(['BEGIN', s.sql,
      `INSERT INTO members (id, restaurant_id, phone, name, points_balance) VALUES ('${other}', '${s.rid}', '+85251111111', 'Other', 0)`,
      coupon({ ...s, mid: other }, `T3-${s.card.slice(0, 8)}`), 'ROLLBACK'])).toThrow(/not a completed card of this member/)
  })

  it('AC-2 (R1): no new function is executable by anon or authenticated; all are SECURITY DEFINER with search_path', () => {
    const out = session([`SELECT p.proname || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') || ':'
        || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || p.prosecdef || ':' || array_to_string(p.proconfig, ';')
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN ('stamp_card_reward_issued')`])
    expect(out).toBe('stamp_card_reward_issued:false:false:true:search_path=public, pg_temp')
  })

  it('r2 M3: only the service role may write coupons.stamp_card_id; anon and authenticated keep every other column', () => {
    const priv = (role: string, column: string) =>
      `SELECT '${role}.${column}=' || has_column_privilege('${role}', 'public.coupons', '${column}', 'INSERT')
        || ':' || has_column_privilege('${role}', 'public.coupons', '${column}', 'UPDATE')`
    const out = session(['BEGIN', { file: MIGRATION }, { file: MIGRATION },
      priv('authenticated', 'stamp_card_id'), priv('anon', 'stamp_card_id'), priv('service_role', 'stamp_card_id'),
      priv('authenticated', 'code'), priv('authenticated', 'description'), priv('anon', 'code'),
      `SELECT 'unwritable=' || count(*) FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = 'coupons'
         AND c.column_name <> 'stamp_card_id' AND NOT has_column_privilege('authenticated', 'public.coupons', c.column_name, 'INSERT')`,
      'ROLLBACK'])
    for (const line of ['authenticated.stamp_card_id=false:false', 'anon.stamp_card_id=false:false', 'service_role.stamp_card_id=true:true',
      'authenticated.code=true:true', 'authenticated.description=true:true', 'anon.code=true:true', 'unwritable=0']) {
      expect(out).toContain(line)
    }
  })

  it('r2 M3: an authenticated INSERT or UPDATE that sets stamp_card_id is refused', () => {
    const s = seed()
    expect(() => session(['BEGIN', { file: MIGRATION }, s.sql, 'SET LOCAL ROLE authenticated', coupon(s, `T6-${s.card.slice(0, 8)}`), 'ROLLBACK']))
      .toThrow(/permission denied for table coupons/)
    const plain = `INSERT INTO coupons (restaurant_id, type, code, status, member_id, max_uses, is_active)
      VALUES ('${s.rid}', 'reward', 'T7-${s.card.slice(0, 8)}', 'active', '${s.mid}', 1, true)`
    expect(() => session(['BEGIN', { file: MIGRATION }, s.sql, plain, 'SET LOCAL ROLE authenticated',
      `UPDATE coupons SET stamp_card_id = '${s.card}' WHERE code = 'T7-${s.card.slice(0, 8)}'`, 'ROLLBACK']))
      .toThrow(/permission denied for table coupons/)
  })
})
