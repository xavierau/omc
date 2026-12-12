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
import { reversalKey, saleKey } from '@/domain/eats365/transaction-keys'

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
/** token null = the POS sent no request_token (r8). */
const redeemSql = (t: { iid: string; rid: string; mid: string }, cid: string, token: string | null) =>
  asService(`SELECT public.eats365_redeem_coupon('${t.iid}', '${t.rid}', '${t.mid}', '${cid}', ${token === null ? 'NULL' : `'${token}'`})`)
const redeem = (t: Parameters<typeof redeemSql>[0], cid: string, token: string | null): Redeem => JSON.parse(psql(redeemSql(t, cid, token)))
const rollback = (t: { iid: string; rid: string }, ref: string, member: string | null = null) =>
  psql(asService(`SELECT public.eats365_rollback_coupon('${t.iid}', '${t.rid}', '${ref}', ${member ? `'${member}'` : 'NULL'})`))
// POINTS_PER_DOLLAR (src/lib/constants.ts) as the app passes it.
const PPD = 10
// r11 (review S1): close and reverse key a POS order reference as the app does
// (transactions.ts): the sale and a reversal's target are saleKey(ref). reverseSql takes raw RPC keys.
const close = (t: { iid: string; rid: string; mid: string | null }, ref: string, amount: number) =>
  JSON.parse(psql(asService(`SELECT public.eats365_close_transaction('${t.iid}', '${t.rid}', ${t.mid ? `'${t.mid}'` : 'NULL'}, '${saleKey(ref)}', ${amount}, ${PPD}, '{"order":{"reference_id":"${ref}"}}')`)))
const reverseSql = (t: { iid: string; rid: string }, type: string, ext: string, target: string, amount: number | null) =>
  asService(`SELECT public.eats365_reverse_points('${t.iid}', '${t.rid}', '${type}', '${ext}', '${target}', ${amount ?? 'NULL'}, ${PPD}, '{"k":"v"}')`)
/** ext = the reversal's own key ('refund:r-1'); target = the order reference, keyed saleKey(target). */
const reverse = (t: { iid: string; rid: string }, type: string, ext: string, target: string, amount: number | null = null) =>
  JSON.parse(psql(reverseSql(t, type, ext, saleKey(target), amount)))
const balance = (mid: string) => Number(psql(`SELECT points_balance FROM members WHERE id = '${mid}'`))
const couponState = (cid: string) => psql(`SELECT status || '|' || current_uses || '|' || (redeemed_at IS NOT NULL) FROM coupons WHERE id = '${cid}'`)

d('r8: request_token optional; an already-redeemed coupon is "used" (2001) with or without a token', () => {
  it('no token -> redeemed once (row has no token), then used; the coupon is consumed once', () => {
    const t = tenant(), cid = coupon(t)
    const first = redeem(t, cid, null)
    expect(first.outcome).toBe('redeemed')
    expect(redeem(t, cid, null)).toEqual({ outcome: 'used' })
    expect(couponState(cid)).toBe('redeemed|1|true')
    expect(psql(`SELECT count(*) || '|' || count(pos_request_token) FROM coupon_redemptions WHERE coupon_id = '${cid}'`)).toBe('1|0')
  })

  it('redeemed with a token -> a new token or no token is used; the same token still replays', () => {
    const t = tenant(), cid = coupon(t)
    const ref = redeem(t, cid, 'tok-r8').reference_id
    expect(redeem(t, cid, 'tok-r8-other')).toEqual({ outcome: 'used' })
    expect(redeem(t, cid, null)).toEqual({ outcome: 'used' })
    expect(redeem(t, cid, 'tok-r8')).toEqual({ outcome: 'replay', reference_id: ref })
    expect(couponState(cid)).toBe('redeemed|1|true')
  })

  it('status redeemed (staff scan) or uses exhausted -> used, with and without a token', () => {
    const t = tenant()
    const scanned = coupon(t), shared = coupon(t)
    psql(`UPDATE coupons SET status = 'redeemed', redeemed_at = now() WHERE id = '${scanned}'`)
    psql(`UPDATE coupons SET type = 'shared', max_uses = 1, current_uses = 1 WHERE id = '${shared}'`)
    for (const cid of [scanned, shared]) {
      expect(redeem(t, cid, null)).toEqual({ outcome: 'used' })
      expect(redeem(t, cid, `fresh-${cid}`)).toEqual({ outcome: 'used' })
    }
    expect(psql(`SELECT count(*) FROM coupon_redemptions WHERE restaurant_id = '${t.rid}'`)).toBe('0')
  })

  it('tokenless calls racing on one personal coupon -> exactly one redeemed', async () => {
    const t = tenant(), cid = coupon(t)
    const results = (await Promise.all([1, 2, 3].map(() => psqlAsync(redeemSql(t, cid, null))))).map((r) => JSON.parse(r) as Redeem)
    expect(results.filter((r) => r.outcome === 'redeemed')).toHaveLength(1)
    expect(results.filter((r) => r.outcome === 'used')).toHaveLength(2)
    expect(couponState(cid)).toBe('redeemed|1|true')
  })
})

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

  it('review F3: a token whose redemption was rolled back is "used" (2001), never a success; the coupon stays unused', () => {
    const t = tenant(), cid = coupon(t)
    const ref = redeem(t, cid, 'tok-rb').reference_id!
    expect(rollback(t, ref)).toBe('rolled_back')
    expect(redeem(t, cid, 'tok-rb')).toEqual({ outcome: 'used' })
    expect(couponState(cid)).toBe('active|0|false')
    expect(psql(`SELECT count(*) FROM coupon_redemptions WHERE coupon_id = '${cid}' AND rolled_back_at IS NULL`)).toBe('0')
  })

  // WAQ-019 (#291) replaces review F7: STOP is marketing-only (owner rule 2026-12-10, WAQ-015), so an
  // unsubscribed member still redeems at the till. A member of another restaurant is still not_found.
  it('WAQ-019: an unsubscribed member\'s coupon -> redeemed, one redemption written', () => {
    const t = tenant(), cid = coupon(t)
    psql(`UPDATE members SET status = 'unsubscribed' WHERE id = '${t.mid}'`)
    expect(redeem(t, cid, 'tok-unsub').outcome).toBe('redeemed')
    expect(psql(`SELECT count(*) FROM coupon_redemptions WHERE coupon_id = '${cid}' AND rolled_back_at IS NULL`)).toBe('1')
  })

  it('review F4 (spec AC-3): a coupon with no till offer and no pos_discount_code -> unsupported; a POS code alone is enough', () => {
    const t = tenant(), bare = coupon(t), posOnly = coupon(t)
    psql(`UPDATE coupons SET discount_type = NULL, discount_value = NULL WHERE id IN ('${bare}', '${posOnly}')`)
    psql(`UPDATE coupons SET pos_discount_code = 'ref_id' WHERE id = '${posOnly}'`)
    expect(redeem(t, bare, 'tok-bare')).toEqual({ outcome: 'unsupported' })
    expect(couponState(bare)).toBe('active|0|false')
    const zero = coupon(t)
    psql(`UPDATE coupons SET discount_value = 0 WHERE id = '${zero}'`)
    expect(redeem(t, zero, 'tok-zero')).toEqual({ outcome: 'unsupported' })
    expect(redeem(t, posOnly, 'tok-pos').outcome).toBe('redeemed')
  })
})

d('review G2 (R10): a token reused concurrently is judged like a sequential reuse', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  it('two concurrent calls share a token on different coupons -> the loser gets token_mismatch, not the winner\'s reference', async () => {
    const t = tenant(), first = coupon(t), second = coupon(t)
    // A holds its redemption open, so B passes the token check, then hits the unique index and waits for A.
    const a = psqlAsync(`BEGIN; ${redeemSql(t, first, 'tok-g2')}; SELECT pg_sleep(1.5); COMMIT;`)
    await sleep(500)
    const b = JSON.parse(await psqlAsync(redeemSql(t, second, 'tok-g2'))) as Redeem
    const aOut = JSON.parse((await a).split('\n')[0]) as Redeem
    expect(aOut.outcome).toBe('redeemed')
    expect(b).toEqual({ outcome: 'token_mismatch' })
    expect(couponState(second)).toBe('active|0|false')
    expect(psql(`SELECT count(*) FROM coupon_redemptions WHERE pos_integration_id = '${t.iid}' AND pos_request_token = 'tok-g2'`)).toBe('1')
  })

  it('the shared token rule: other coupon -> token_mismatch, rolled back -> used, live -> replay, unused -> null', () => {
    const t = tenant(), cid = coupon(t), other = coupon(t)
    const outcome = (token: string, c: string) =>
      psql(asService(`SELECT coalesce(public.eats365_token_outcome('${t.iid}', '${token}', '${c}', '${t.mid}')::text, 'null')`))
    const ref = redeem(t, cid, 'tok-rule').reference_id!
    expect(JSON.parse(outcome('tok-rule', cid))).toEqual({ outcome: 'replay', reference_id: ref })
    expect(JSON.parse(outcome('tok-rule', other))).toEqual({ outcome: 'token_mismatch' })
    rollback(t, ref)
    expect(JSON.parse(outcome('tok-rule', cid))).toEqual({ outcome: 'used' })
    expect(outcome('tok-unused', cid)).toBe('null')
  })
})

d('review G3 (spec AC-3): the listed coupons are filtered before the limit', () => {
  const list = (t: { rid: string; mid: string }, limit = 50): string[] =>
    psql(asService(`SELECT coalesce(string_agg(id::text, ',' ORDER BY expires_at NULLS LAST, id), '') FROM public.eats365_member_coupons('${t.rid}', '${t.mid}', ${limit})`))
      .split(',').filter(Boolean)

  it('60 unusable coupons expiring sooner + 1 valid -> exactly the valid one', () => {
    const t = tenant()
    psql(`INSERT INTO coupons (restaurant_id, member_id, type, code, status, is_active, discount_type, discount_value, expires_at)
          SELECT '${t.rid}', '${t.mid}', 'promo', 'G3' || substr(md5(random()::text), 1, 8), 'active', true, 'percentage', 10,
                 now() - make_interval(days => g)
            FROM generate_series(1, 56) g`)
    const maxed = coupon(t, `max_uses=1`), redeemed = coupon(t), off = coupon(t), bare = coupon(t)
    psql(`UPDATE coupons SET current_uses = 1, expires_at = now() + interval '1 day' WHERE id = '${maxed}';
          UPDATE coupons SET status = 'redeemed', expires_at = now() + interval '1 day' WHERE id = '${redeemed}';
          UPDATE coupons SET is_active = false, expires_at = now() + interval '1 day' WHERE id = '${off}';
          UPDATE coupons SET discount_type = NULL, discount_value = NULL, expires_at = now() + interval '1 day' WHERE id = '${bare}'`)
    const valid = coupon(t, `expires_at=now() + interval '30 days'`)
    expect(list(t)).toEqual([valid])
  })

  it('a shared coupon with a live redemption is not listed; once rolled back it is; another restaurant sees nothing', () => {
    const t = tenant(), other = tenant(), sh = randomUUID()
    psql(`INSERT INTO coupons (id, restaurant_id, member_id, type, code, status, is_active, discount_type, discount_value)
          VALUES ('${sh}', '${t.rid}', '${t.mid}', 'shared', 'G3S${sh.slice(0, 5)}', 'active', true, 'fixed_amount', 20)`)
    const ref = redeem(t, sh, 'tok-g3').reference_id!
    expect(list(t)).not.toContain(sh)
    rollback(t, ref)
    expect(list(t)).toContain(sh)
    expect(list({ rid: other.rid, mid: t.mid })).toEqual([])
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
    close(b, 'b-order', 200)
    // A's void can only ever wait for an A order with that reference (review F5); B's sale is untouched.
    expect(reverse(a, 'void', 'void:b-order', 'b-order')).toMatchObject({ outcome: 'pending' })
    expect(balance(b.mid)).toBe(70)
    expect(psql(`SELECT points_awarded FROM pos_transactions WHERE pos_integration_id = '${b.iid}' AND external_transaction_id = 'sale:b-order'`)).toBe('20')
  })
})

d('AC-8..AC-10 + R9: points per order, reversals capped at what the order earned', () => {
  it('close once per reference; repeat changes nothing; no member -> 0 points recorded', () => {
    const t = tenant()
    expect(close(t, 'o-1', 250)).toMatchObject({ outcome: 'closed', points: 25, balance: 25 })
    expect(close(t, 'o-1', 250)).toEqual({ outcome: 'duplicate' })
    expect(balance(t.mid)).toBe(25)
    expect(close({ ...t, mid: null }, 'o-2', 100)).toMatchObject({ outcome: 'closed', points: 0 })
    expect(balance(t.mid)).toBe(25)
  })

  it('close earns floor(final_price / POINTS_PER_DOLLAR): 259.9 -> 25, 9.99 -> 0', () => {
    const t = tenant()
    expect(close(t, 'o-a', 259.9)).toMatchObject({ points: 25 })
    expect(close(t, 'o-b', 9.99)).toMatchObject({ points: 0 })
    expect(balance(t.mid)).toBe(25)
  })

  it('close earns 10; two $80 refunds take 8 then 2; a void after that takes nothing', () => {
    const t = tenant()
    close(t, 'o-1', 100)
    expect(reverse(t, 'refund', 'refund:r-1', 'o-1', 80)).toMatchObject({ outcome: 'reversed', points: 8 })
    expect(reverse(t, 'refund', 'refund:r-2', 'o-1', 80)).toMatchObject({ outcome: 'reversed', points: 2 })
    expect(reverse(t, 'refund', 'refund:r-2', 'o-1', 80)).toEqual({ outcome: 'duplicate' })
    expect(reverse(t, 'void', 'void:o-1', 'o-1')).toMatchObject({ outcome: 'reversed', points: 0 })
    expect(balance(t.mid)).toBe(0)
    expect(psql(`SELECT string_agg(type || ':' || points_awarded || ':' || coalesce(target_external_transaction_id, '-') || ':' || (raw_payload <> '{}'), ',' ORDER BY processed_at, points_awarded)
                 FROM pos_transactions WHERE pos_integration_id = '${t.iid}'`)).toBe('sale:10:-:true,refund:-8:sale:o-1:true,refund:-2:sale:o-1:true,void:0:sale:o-1:true')
  })

  it('review F8: a $100 sale and ten $9.99 refunds reverse 9 points in total, not 0', () => {
    const t = tenant()
    close(t, 'o-1', 100)
    for (let n = 1; n <= 10; n++) reverse(t, 'refund', `refund:r-${n}`, 'o-1', 9.99)
    expect(psql(`SELECT -sum(points_awarded) FROM pos_transactions WHERE target_external_transaction_id = 'sale:o-1' AND pos_integration_id = '${t.iid}'`)).toBe('9')
    expect(balance(t.mid)).toBe(1)
  })

  it('a void after a partial refund removes only the remainder, once', () => {
    const t = tenant()
    close(t, 'o-1', 250)
    reverse(t, 'refund', 'refund:r-1', 'o-1', 50)
    expect(reverse(t, 'void', 'void:o-1', 'o-1')).toMatchObject({ points: 20 })
    expect(reverse(t, 'void', 'void:o-1', 'o-1')).toEqual({ outcome: 'duplicate' })
    expect(balance(t.mid)).toBe(0)
  })

  it('concurrent refunds never total more than the award', async () => {
    const t = tenant()
    close(t, 'o-1', 100)
    await Promise.all([1, 2, 3, 4].map((n) => psqlAsync(reverseSql(t, 'refund', `refund:rr-${n}`, saleKey('o-1'), 80))))
    expect(psql(`SELECT -sum(points_awarded) FROM pos_transactions WHERE target_external_transaction_id = 'sale:o-1' AND pos_integration_id = '${t.iid}'`)).toBe('10')
    expect(balance(t.mid)).toBe(0)
  })

  it('the balance never goes below 0 when the member already spent the points', () => {
    const t = tenant()
    close(t, 'o-1', 250)
    psql(`UPDATE members SET points_balance = 3 WHERE id = '${t.mid}'`)
    reverse(t, 'void', 'void:o-1', 'o-1')
    expect(balance(t.mid)).toBe(0)
  })
})

d('review F5: a void or refund that arrives before its close is kept and applied at the close', () => {
  it('void X then close X -> the member keeps 0 points from X; a repeat void changes nothing', () => {
    const t = tenant()
    expect(reverse(t, 'void', 'void:o-9', 'o-9')).toMatchObject({ outcome: 'pending' })
    expect(close(t, 'o-9', 90)).toMatchObject({ outcome: 'closed', points: 9, reversed_points: 9 })
    expect(balance(t.mid)).toBe(0)
    expect(reverse(t, 'void', 'void:o-9', 'o-9')).toEqual({ outcome: 'duplicate' })
    expect(psql(`SELECT type || ':' || points_awarded || ':' || pending_reversal || ':' || (member_id = '${t.mid}') FROM pos_transactions
                 WHERE pos_integration_id = '${t.iid}' AND external_transaction_id = 'void:o-9'`)).toBe('void:-9:false:true')
  })

  it('a $50 refund then the $100 close -> net 5 points; a later void takes the other 5', () => {
    const t = tenant()
    expect(reverse(t, 'refund', 'refund:r-early', 'o-7', 50)).toMatchObject({ outcome: 'pending' })
    expect(balance(t.mid)).toBe(0)
    expect(close(t, 'o-7', 100)).toMatchObject({ points: 10, reversed_points: 5, balance: 5 })
    expect(reverse(t, 'void', 'void:o-7', 'o-7')).toMatchObject({ outcome: 'reversed', points: 5 })
    expect(balance(t.mid)).toBe(0)
  })

  it('pending reversals keep the R9 cap: two early $80 refunds and a void against a $100 close remove 10, not 26', () => {
    const t = tenant(30)
    reverse(t, 'refund', 'refund:r-1', 'o-5', 80)
    reverse(t, 'refund', 'refund:r-2', 'o-5', 80)
    reverse(t, 'void', 'void:o-5', 'o-5')
    expect(close(t, 'o-5', 100)).toMatchObject({ points: 10, reversed_points: 10, balance: 30 })
    expect(psql(`SELECT count(*) FROM pos_transactions WHERE pos_integration_id = '${t.iid}' AND pending_reversal`)).toBe('0')
  })

  it('review G8: a pending void applied at the close records the sale amount', () => {
    const t = tenant()
    reverse(t, 'void', 'void:o-g8', 'o-g8')
    close(t, 'o-g8', 88)
    expect(Number(psql(`SELECT amount FROM pos_transactions WHERE pos_integration_id = '${t.iid}' AND external_transaction_id = 'void:o-g8'`))).toBe(88)
  })

  it('a void racing its close is applied exactly once', async () => {
    const t = tenant()
    const closeSql = asService(`SELECT public.eats365_close_transaction('${t.iid}', '${t.rid}', '${t.mid}', '${saleKey('o-r')}', 100, ${PPD}, '{}')`)
    await Promise.all([psqlAsync(closeSql), psqlAsync(reverseSql(t, 'void', 'void:o-r', saleKey('o-r'), null))])
    expect(balance(t.mid)).toBe(0)
    expect(psql(`SELECT count(*) FROM pos_transactions WHERE pos_integration_id = '${t.iid}' AND pending_reversal`)).toBe('0')
  })
})

d('review H2: void and refund keys live in their own namespace, never the sale one', () => {
  it('a refund whose reference_id equals its target still reverses points', () => {
    const t = tenant(0)
    close(t, 'o-h2', 100)
    expect(reverse(t, 'refund', 'refund:o-h2', 'o-h2', 50)).toMatchObject({ outcome: 'reversed', points: 5 })
    expect(balance(t.mid)).toBe(5)
  })

  it('a close after a refund with reference X still earns for order X', () => {
    const t = tenant(0)
    close(t, 'o-a', 100)
    reverse(t, 'refund', 'refund:x-1', 'o-a', 20)
    expect(close(t, 'x-1', 300)).toMatchObject({ outcome: 'closed', points: 30 })
    expect(balance(t.mid)).toBe(38)
  })

  it('an unprefixed or bare key is refused, nothing written', () => {
    const t = tenant(0)
    close(t, 'o-b', 100)
    const sale = saleKey('o-b')
    expect(() => psql(reverseSql(t, 'refund', 'r-raw', sale, 50))).toThrow(/key must be refund:<reference>/)
    expect(() => psql(reverseSql(t, 'void', 'o-b', sale, null))).toThrow(/key must be void:<reference>/)
    expect(() => psql(reverseSql(t, 'refund', 'refund:', sale, 50))).toThrow(/key must be/)
    expect(() => psql(reverseSql(t, 'refund', 'void:r-1', sale, 50))).toThrow(/key must be/)
    expect(psql(`SELECT count(*) FROM pos_transactions WHERE pos_integration_id = '${t.iid}'`)).toBe('1')
    expect(balance(t.mid)).toBe(10)
  })
})

d('review S1 (r11): a sale reference that looks like a reversal key never collides with one', () => {
  // POS-level calls, keyed exactly as src/application/eats365-crm/transactions.ts keys them.
  const posClose = (t: { iid: string; rid: string; mid: string | null }, ref: string, amount: number) => close(t, ref, amount)
  const posRefund = (t: { iid: string; rid: string }, ref: string, target: string, amount: number) =>
    reverse(t, 'refund', reversalKey('refund', ref), target, amount)
  const posVoid = (t: { iid: string; rid: string }, ref: string) => reverse(t, 'void', reversalKey('void', ref), ref)

  it("close 'refund:r-9', then refund r-9 of o-2 -> the reversal is written and the points come back", () => {
    const t = tenant(0)
    expect(posClose(t, 'o-2', 200)).toMatchObject({ outcome: 'closed', points: 20 })
    expect(posClose(t, 'refund:r-9', 50)).toMatchObject({ outcome: 'closed', points: 5 })
    expect(posRefund(t, 'r-9', 'o-2', 200)).toMatchObject({ outcome: 'reversed', points: 20 })
    expect(balance(t.mid)).toBe(5)
  })

  it("void o-1 first (pending), then close 'void:o-1' -> that order earns", () => {
    const t = tenant(0)
    expect(posVoid(t, 'o-1')).toMatchObject({ outcome: 'pending' })
    expect(posClose(t, 'void:o-1', 100)).toMatchObject({ outcome: 'closed', points: 10, reversed_points: 0 })
    expect(balance(t.mid)).toBe(10)
  })

  it('an unprefixed or bare sale key, as close key or reversal target, is refused; nothing written', () => {
    const t = tenant(0)
    const closeSql = (key: string) => asService(`SELECT public.eats365_close_transaction('${t.iid}', '${t.rid}', '${t.mid}', '${key}', 100, ${PPD}, '{}')`)
    expect(() => psql(closeSql('o-raw'))).toThrow(/key must be sale:<reference>/)
    expect(() => psql(closeSql('sale:'))).toThrow(/key must be sale:<reference>/)
    expect(() => psql(closeSql('refund:o-raw'))).toThrow(/key must be sale:<reference>/)
    expect(() => psql(reverseSql(t, 'void', 'void:o-raw', 'o-raw', null))).toThrow(/target must be sale:<reference>/)
    expect(() => psql(reverseSql(t, 'refund', 'refund:r-1', 'sale:', 5))).toThrow(/target must be sale:<reference>/)
    expect(psql(`SELECT count(*) FROM pos_transactions WHERE pos_integration_id = '${t.iid}'`)).toBe('0')
    expect(balance(t.mid)).toBe(0)
  })
})

d('review H3: a negative refund final_price counts by its absolute value', () => {
  it('close 120 (12 points), refund -120 -> reverses 12, stored amount 120', () => {
    const t = tenant(0)
    close(t, 'o-h3', 120)
    expect(reverse(t, 'refund', 'refund:r-neg', 'o-h3', -120)).toMatchObject({ outcome: 'reversed', points: 12 })
    expect(balance(t.mid)).toBe(0)
    expect(Number(psql(`SELECT amount FROM pos_transactions WHERE pos_integration_id = '${t.iid}' AND external_transaction_id = 'refund:r-neg'`))).toBe(120)
  })

  it('an early -50 refund waits as +50 and is applied by the $100 close: net 5', () => {
    const t = tenant(0)
    expect(reverse(t, 'refund', 'refund:r-neg-early', 'o-h3b', -50)).toMatchObject({ outcome: 'pending' })
    expect(close(t, 'o-h3b', 100)).toMatchObject({ points: 10, reversed_points: 5, balance: 5 })
  })
})

d('review H6: rollback with a member_id must name the redemption\'s member', () => {
  it('another member -> not_found, the redemption and coupon unchanged; the right member -> rolled_back', () => {
    const t = tenant()
    const cid = coupon(t)
    const ref = redeem(t, cid, 'tok-h6').reference_id!
    expect(rollback(t, ref, randomUUID())).toBe('not_found')
    expect(psql(`SELECT rolled_back_at IS NULL FROM coupon_redemptions WHERE id = '${ref}'`)).toBe('t')
    expect(couponState(cid)).toBe('redeemed|1|true')
    expect(rollback(t, ref, t.mid)).toBe('rolled_back')
    expect(rollback(t, ref, randomUUID())).toBe('not_found')
    expect(rollback(t, ref, t.mid)).toBe('already_rolled_back')
  })

  it('no member_id -> rolled back as before', () => {
    const t = tenant()
    const ref = redeem(t, coupon(t), 'tok-h6b').reference_id!
    expect(rollback(t, ref, null)).toBe('rolled_back')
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

d('r10 (migration 105): a stored POS offer list makes a coupon one the till can apply', () => {
  /** A coupon with no discount of its own, only the given stored lists (SQL literals). */
  function storedCoupon(t: { rid: string; mid: string }, offers: string, conditions = 'NULL') {
    const id = randomUUID()
    psql(`INSERT INTO coupons (id, restaurant_id, member_id, type, code, status, is_active, discount_type, discount_value,
                               expires_at, pos_offer_list, pos_condition_list)
          VALUES ('${id}', '${t.rid}', '${t.mid}', 'promo', 'E${id.slice(0, 5).toUpperCase()}', 'active', true, NULL, NULL,
                  now() + interval '1 day', ${offers}, ${conditions})`)
    return id
  }
  const listed = (t: { rid: string; mid: string }) => psql(asService(
    `SELECT string_agg(id || '|' || COALESCE(pos_offer_list::text, '-') || '|' || COALESCE(pos_condition_list::text, '-'), ';')
       FROM public.eats365_member_coupons('${t.rid}', '${t.mid}', 50)`))

  it('free item (offer_type 5) with a condition: listed with both lists as stored, then redeemed once', () => {
    const t = tenant()
    const offers = '[{"offer_type": 5, "product_code_list": ["000001"]}]'
    const conditions = '[{"quantity": 5, "condition_type": 3}]'
    const cid = storedCoupon(t, `'${offers}'::jsonb`, `'${conditions}'::jsonb`)
    expect(listed(t)).toBe(`${cid}|[{"offer_type": 5, "product_code_list": ["000001"]}]|[{"quantity": 5, "condition_type": 3}]`)
    expect(redeem(t, cid, 'r10-a').outcome).toBe('redeemed')
    expect(redeem(t, cid, 'r10-b').outcome).toBe('used')
  })

  it('an empty stored offer list and no discount -> not listed, redeem unsupported', () => {
    const t = tenant()
    const cid = storedCoupon(t, `'[]'::jsonb`)
    expect(listed(t)).toBe('')
    expect(redeem(t, cid, null).outcome).toBe('unsupported')
  })

  it('a stored value that is not an array is refused by the table', () => {
    const t = tenant()
    expect(() => storedCoupon(t, `'{"offer_type": 1}'::jsonb`)).toThrow(/coupons_pos_offer_list_is_array/)
    expect(() => storedCoupon(t, `'[{"offer_type": 1, "discount_percentage": 10}]'::jsonb`, `'"x"'::jsonb`))
      .toThrow(/coupons_pos_condition_list_is_array/)
  })

  it('review N2 (r11): a stored offer list and a POS discount code on one coupon are refused by the table', () => {
    const t = tenant()
    const offers = `'[{"offer_type": 1, "discount_percentage": 10}]'::jsonb`
    expect(() => psql(`INSERT INTO coupons (restaurant_id, member_id, type, code, status, is_active, pos_discount_code, pos_offer_list)
                       VALUES ('${t.rid}', '${t.mid}', 'promo', 'EN2${randomUUID().slice(0, 4)}', 'active', true, 'ref_id', ${offers})`))
      .toThrow(/coupons_pos_offer_list_or_discount_code/)
    const cid = storedCoupon(t, offers)
    expect(() => psql(`UPDATE coupons SET pos_discount_code = 'ref_id' WHERE id = '${cid}'`)).toThrow(/coupons_pos_offer_list_or_discount_code/)
    psql(`UPDATE coupons SET pos_discount_code = '  ' WHERE id = '${cid}'`)
  })
})
