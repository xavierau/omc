/**
 * DB INTEGRATION TESTS for migration 104 (EATS-001; threat R3, R9, R10, R11;
 * spec AC-5..AC-10). The four RPCs run on a real Postgres as service_role,
 * with real concurrency (separate psql connections) for the races.
 *
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/application/eats365-crm/__tests__/eats365-crm.db.test.ts
 *
 * Fake data only; cleanup deletes only the restaurants this run created.
 */
import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { describe, it, expect, afterAll } from 'vitest'

const RUN = process.env.RUN_DB_TESTS === '1'
// Each test spawns many psql processes; on a loaded shared machine that outlasts vitest's 5 s default.
const d = (name: string, fn: () => void) => (RUN ? describe(name, { timeout: 60_000 }, fn) : describe.skip(name, fn))
const execFileAsync = promisify(execFile)

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const args = (sql: string) => [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql]
const env = () => ({ ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' })
const psql = (sql: string) => execFileSync('psql', args(sql), { env: env(), encoding: 'utf8' }).trim()
const psqlAsync = async (sql: string) => (await execFileAsync('psql', args(sql), { env: env(), encoding: 'utf8' })).stdout.trim()
const asService = (sql: string) => `SET ROLE service_role; ${sql}`

const created: string[] = []
afterAll(() => {
  if (!RUN) return
  for (const id of created.splice(0)) {
    psql(`DELETE FROM coupon_redemptions WHERE restaurant_id = '${id}'; DELETE FROM pos_transactions WHERE restaurant_id = '${id}';
          DELETE FROM events WHERE restaurant_id = '${id}'; DELETE FROM coupons WHERE restaurant_id = '${id}';
          DELETE FROM campaigns WHERE restaurant_id = '${id}'; DELETE FROM members WHERE restaurant_id = '${id}';
          DELETE FROM pos_integrations WHERE restaurant_id = '${id}'; DELETE FROM restaurants WHERE id = '${id}'`)
  }
})

/** A fake restaurant with an eats365 integration and one member holding `points`. */
function tenant(points = 0) {
  const rid = randomUUID(), iid = randomUUID(), mid = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-001', 'eats001-${rid}', '+85230000000')`)
  created.push(rid)
  psql(`INSERT INTO pos_integrations (id, restaurant_id, provider, name, webhook_secret, credentials)
        VALUES ('${iid}', '${rid}', 'eats365', 'Eats365', 'unused', '{"key_sha256":"${'0'.repeat(64)}"}')`)
  psql(`INSERT INTO members (id, restaurant_id, phone, name, points_balance) VALUES ('${mid}', '${rid}', '+8525${mid.slice(0, 7).replace(/\D/g, '1').padEnd(7, '1')}', 'Diner', ${points})`)
  return { rid, iid, mid }
}

function coupon(t: { rid: string; mid: string }, over = '') {
  const id = randomUUID()
  const code = `E${id.slice(0, 5).toUpperCase()}`
  psql(`INSERT INTO coupons (id, restaurant_id, member_id, type, code, status, is_active, discount_type, discount_value${over ? ', ' + over.split('=')[0] : ''})
        VALUES ('${id}', '${t.rid}', '${t.mid}', 'promo', '${code}', 'active', true, 'percentage', 10${over ? ', ' + over.split('=')[1] : ''})`)
  return id
}

type Redeem = { outcome: string; reference_id?: string }
const redeemSql = (t: { iid: string; rid: string; mid: string }, cid: string, token: string) =>
  asService(`SELECT public.eats365_redeem_coupon('${t.iid}', '${t.rid}', '${t.mid}', '${cid}', '${token}')`)
const redeem = (t: Parameters<typeof redeemSql>[0], cid: string, token: string): Redeem => JSON.parse(psql(redeemSql(t, cid, token)))
const rollback = (t: { iid: string; rid: string }, ref: string) =>
  psql(asService(`SELECT public.eats365_rollback_coupon('${t.iid}', '${t.rid}', '${ref}')`))
const close = (t: { iid: string; rid: string; mid: string | null }, ref: string, amount: number, points: number) =>
  JSON.parse(psql(asService(`SELECT public.eats365_close_transaction('${t.iid}', '${t.rid}', ${t.mid ? `'${t.mid}'` : 'NULL'}, '${ref}', ${amount}, ${points}, '{"order":{"reference_id":"${ref}"}}')`)))
const reverseSql = (t: { iid: string; rid: string }, type: string, ext: string, target: string, requested: number) =>
  asService(`SELECT public.eats365_reverse_points('${t.iid}', '${t.rid}', '${type}', '${ext}', '${target}', ${requested}, NULL, '{"k":"v"}')`)
const reverse = (t: { iid: string; rid: string }, type: string, ext: string, target: string, requested = 0) =>
  JSON.parse(psql(reverseSql(t, type, ext, target, requested)))
const balance = (mid: string) => Number(psql(`SELECT points_balance FROM members WHERE id = '${mid}'`))
const couponState = (cid: string) => psql(`SELECT status || '|' || current_uses || '|' || (redeemed_at IS NOT NULL) FROM coupons WHERE id = '${cid}'`)

d('R10 + R11: redeem is atomic and idempotent per (integration, request_token)', () => {
  it('same token twice -> same reference, used once, redemption row carries integration + token', () => {
    const t = tenant(), cid = coupon(t)
    const first = redeem(t, cid, 'tok-a')
    expect(first.outcome).toBe('redeemed')
    expect(redeem(t, cid, 'tok-a')).toEqual({ outcome: 'replay', reference_id: first.reference_id })
    expect(couponState(cid)).toBe('redeemed|1|true')
    expect(psql(`SELECT pos_integration_id || '|' || pos_request_token || '|' || (rolled_back_at IS NULL) FROM coupon_redemptions WHERE coupon_id = '${cid}'`))
      .toBe(`${t.iid}|tok-a|true`)
  })

  it('two tokens racing on one personal coupon -> exactly one redeemed and one used', async () => {
    const t = tenant(), cid = coupon(t)
    const results = (await Promise.all([1, 2, 3, 4].map((n) => psqlAsync(redeemSql(t, cid, `race-${n}`))))).map((r) => JSON.parse(r) as Redeem)
    expect(results.filter((r) => r.outcome === 'redeemed')).toHaveLength(1)
    expect(results.filter((r) => r.outcome === 'used')).toHaveLength(3)
    expect(couponState(cid)).toBe('redeemed|1|true')
  })

  it('the same token racing -> one redemption, every caller gets its reference', async () => {
    const t = tenant(), cid = coupon(t)
    const results = (await Promise.all([1, 2, 3].map(() => psqlAsync(redeemSql(t, cid, 'same'))))).map((r) => JSON.parse(r) as Redeem)
    expect(new Set(results.map((r) => r.reference_id)).size).toBe(1)
    expect(results.filter((r) => r.outcome === 'redeemed')).toHaveLength(1)
    expect(psql(`SELECT count(*) FROM coupon_redemptions WHERE coupon_id = '${cid}'`)).toBe('1')
  })

  it('expired / inactive / a token reused for another coupon', () => {
    const t = tenant()
    expect(redeem(t, coupon(t, `expires_at=now() - interval '1 day'`), 'x1').outcome).toBe('expired')
    const off = coupon(t)
    psql(`UPDATE coupons SET is_active = false WHERE id = '${off}'`)
    expect(redeem(t, off, 'x2').outcome).toBe('inactive')
    redeem(t, coupon(t), 'x3')
    expect(redeem(t, coupon(t), 'x3').outcome).toBe('token_mismatch')
  })
})

d('AC-7: rollback gives the coupon back once, and the campaign counter with it', () => {
  it('0 -> already rolled back; coupon active again and redeemable with a new token', () => {
    const t = tenant()
    const camp = randomUUID()
    psql(`INSERT INTO campaigns (id, restaurant_id, type, template, redeemed_count) VALUES ('${camp}', '${t.rid}', 'promo', 'x', 0)`)
    const cid = coupon(t, `campaign_id='${camp}'`)
    const ref = redeem(t, cid, 'r-1').reference_id!
    expect(psql(`SELECT redeemed_count FROM campaigns WHERE id = '${camp}'`)).toBe('1')
    expect(rollback(t, ref)).toBe('rolled_back')
    expect(rollback(t, ref)).toBe('already_rolled_back')
    expect(couponState(cid)).toBe('active|0|false')
    expect(psql(`SELECT redeemed_count FROM campaigns WHERE id = '${camp}'`)).toBe('0')
    expect(psql(`SELECT rolled_back_at IS NOT NULL FROM coupon_redemptions WHERE id = '${ref}'`)).toBe('t')
    expect(redeem(t, cid, 'r-2').outcome).toBe('redeemed')
    expect(rollback(t, randomUUID())).toBe('not_found')
  })
})

d('R3: another restaurant behaves as if it did not exist', () => {
  it("A's Sid cannot redeem, roll back or void B's things; B is unchanged", () => {
    const a = tenant(), b = tenant(50), bCoupon = coupon(b)
    expect(redeem({ ...a, mid: b.mid }, bCoupon, 'cross').outcome).toBe('not_found')
    const bRef = redeem(b, bCoupon, 'b-own').reference_id!
    expect(rollback(a, bRef)).toBe('not_found')
    expect(couponState(bCoupon)).toBe('redeemed|1|true')
    close(b, 'b-order', 200, 20)
    expect(reverse(a, 'void', 'void:b-order', 'b-order')).toEqual({ outcome: 'unknown_target' })
    expect(balance(b.mid)).toBe(70)
  })
})

d('AC-8..AC-10 + R9: points per order, reversals capped at what the order earned', () => {
  it('close once per reference; repeat changes nothing; no member -> 0 points recorded', () => {
    const t = tenant()
    expect(close(t, 'o-1', 250, 25)).toMatchObject({ outcome: 'closed', points: 25, balance: 25 })
    expect(close(t, 'o-1', 250, 25)).toEqual({ outcome: 'duplicate' })
    expect(balance(t.mid)).toBe(25)
    expect(close({ ...t, mid: null }, 'o-2', 100, 10)).toMatchObject({ outcome: 'closed', points: 0 })
    expect(balance(t.mid)).toBe(25)
  })

  it('close earns 10; two refunds of 8 take 8 then 2; a void after that takes nothing', () => {
    const t = tenant()
    close(t, 'o-1', 100, 10)
    expect(reverse(t, 'refund', 'r-1', 'o-1', 8)).toMatchObject({ outcome: 'reversed', points: 8 })
    expect(reverse(t, 'refund', 'r-2', 'o-1', 8)).toMatchObject({ outcome: 'reversed', points: 2 })
    expect(reverse(t, 'refund', 'r-2', 'o-1', 8)).toEqual({ outcome: 'duplicate' })
    expect(reverse(t, 'void', 'void:o-1', 'o-1')).toMatchObject({ outcome: 'reversed', points: 0 })
    expect(balance(t.mid)).toBe(0)
    expect(psql(`SELECT string_agg(type || ':' || points_awarded || ':' || coalesce(target_external_transaction_id, '-') || ':' || (raw_payload <> '{}'), ',' ORDER BY processed_at, points_awarded)
                 FROM pos_transactions WHERE pos_integration_id = '${t.iid}'`)).toBe('sale:10:-:true,refund:-8:o-1:true,refund:-2:o-1:true,void:0:o-1:true')
  })

  it('a void after a partial refund removes only the remainder, once', () => {
    const t = tenant()
    close(t, 'o-1', 250, 25)
    reverse(t, 'refund', 'r-1', 'o-1', 5)
    expect(reverse(t, 'void', 'void:o-1', 'o-1')).toMatchObject({ points: 20 })
    expect(reverse(t, 'void', 'void:o-1', 'o-1')).toEqual({ outcome: 'duplicate' })
    expect(balance(t.mid)).toBe(0)
  })

  it('concurrent refunds never total more than the award', async () => {
    const t = tenant()
    close(t, 'o-1', 100, 10)
    await Promise.all([1, 2, 3, 4].map((n) => psqlAsync(reverseSql(t, 'refund', `rr-${n}`, 'o-1', 8))))
    expect(psql(`SELECT -sum(points_awarded) FROM pos_transactions WHERE target_external_transaction_id = 'o-1' AND pos_integration_id = '${t.iid}'`)).toBe('10')
    expect(balance(t.mid)).toBe(0)
  })

  it('the balance never goes below 0 when the member already spent the points', () => {
    const t = tenant()
    close(t, 'o-1', 250, 25)
    psql(`UPDATE members SET points_balance = 3 WHERE id = '${t.mid}'`)
    reverse(t, 'void', 'void:o-1', 'o-1')
    expect(balance(t.mid)).toBe(0)
  })

  it('a void of an unknown order is not recorded, so a later close stays voidable', () => {
    const t = tenant()
    expect(reverse(t, 'void', 'void:o-9', 'o-9')).toEqual({ outcome: 'unknown_target' })
    close(t, 'o-9', 90, 9)
    expect(reverse(t, 'void', 'void:o-9', 'o-9')).toMatchObject({ outcome: 'reversed', points: 9 })
  })
})

d('grants: the RPCs are service_role only', () => {
  it('anon and authenticated cannot execute them', () => {
    for (const role of ['anon', 'authenticated']) {
      const can = psql(`SELECT bool_or(has_function_privilege('${role}', p.oid, 'EXECUTE')) FROM pg_proc p WHERE p.proname LIKE 'eats365_%'`)
      expect(can).toBe('f')
    }
  })
})
