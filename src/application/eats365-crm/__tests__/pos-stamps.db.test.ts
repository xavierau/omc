/**
 * DB INTEGRATION TESTS for migration 107 (EATS-004; threat R1-R4; spec AC-1..AC-4).
 * eats365_pos_stamp / eats365_pos_unstamp run on a real Postgres as service_role, after
 * the migration-104 close / void RPCs, exactly as transactions.ts calls them.
 *
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/application/eats365-crm/__tests__/pos-stamps.db.test.ts
 *
 * Fake data only; cleanup deletes only the restaurants this run created.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, afterAll } from 'vitest'
import { reversalKey, saleKey } from '@/domain/eats365/transaction-keys'

const RUN = process.env.RUN_DB_TESTS === '1'
const d = (name: string, fn: () => void) => (RUN ? describe(name, { timeout: 60_000 }, fn) : describe.skip(name, fn))

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()
const asService = (sql: string) => `SET ROLE service_role; ${sql}`
const PPD = 10

const created: string[] = []
afterAll(() => {
  if (!RUN) return
  for (const id of created.splice(0)) {
    psql(`DELETE FROM pos_transactions WHERE restaurant_id = '${id}'; DELETE FROM events WHERE restaurant_id = '${id}';
          DELETE FROM member_stamp_cards WHERE restaurant_id = '${id}'; DELETE FROM stamp_campaigns WHERE restaurant_id = '${id}';
          DELETE FROM rewards WHERE restaurant_id = '${id}'; DELETE FROM members WHERE restaurant_id = '${id}';
          DELETE FROM pos_integrations WHERE restaurant_id = '${id}'; DELETE FROM restaurants WHERE id = '${id}'`)
  }
})

interface Tenant { rid: string; iid: string; mid: string; cid: string }

/** A fake restaurant: an eats365 integration, one member, an active stamp campaign (required, cap). */
function tenant(required = 3, cap = 1): Tenant {
  const rid = randomUUID(), iid = randomUUID(), mid = randomUUID(), rw = randomUUID(), cid = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-004', 'eats004-${rid}', '+85230000000')`)
  created.push(rid)
  psql(`INSERT INTO pos_integrations (id, restaurant_id, provider, name, webhook_secret, credentials)
        VALUES ('${iid}', '${rid}', 'eats365', 'Eats365', 'unused', '{"key_sha256":"${'0'.repeat(64)}"}')`)
  psql(`INSERT INTO members (id, restaurant_id, phone, name, points_balance) VALUES ('${mid}', '${rid}', '+8525${mid.slice(0, 7).replace(/\D/g, '1')}', 'Diner', 0)`)
  psql(`INSERT INTO rewards (id, restaurant_id, name, points_cost, discount_type, discount_value) VALUES ('${rw}', '${rid}', 'Free coffee', 0, 'fixed_amount', 30)`)
  psql(`INSERT INTO stamp_campaigns (id, restaurant_id, name, stamps_required, reward_id, status, max_stamps_per_day)
        VALUES ('${cid}', '${rid}', 'Coffee card', ${required}, '${rw}', 'active', ${cap})`)
  return { rid, iid, mid, cid }
}

const lit = (v: string | null) => (v === null ? 'NULL' : `'${v}'`)
const close = (t: Tenant, ref: string, amount: number, member: string | null = t.mid) =>
  JSON.parse(psql(asService(`SELECT public.eats365_close_transaction('${t.iid}', '${t.rid}', ${lit(member)}, '${saleKey(ref)}', ${amount}, ${PPD}, '{}')`)))
const voidSale = (t: Tenant, ref: string) =>
  JSON.parse(psql(asService(`SELECT public.eats365_reverse_points('${t.iid}', '${t.rid}', 'void', '${reversalKey('void', ref)}', '${saleKey(ref)}', NULL, ${PPD}, '{}')`)))
const refund = (t: Tenant, ref: string, target: string, amount: number) =>
  JSON.parse(psql(asService(`SELECT public.eats365_reverse_points('${t.iid}', '${t.rid}', 'refund', '${reversalKey('refund', ref)}', '${saleKey(target)}', ${amount}, ${PPD}, '{}')`)))

type Scope = { iid: string; rid: string }
const stamp = (s: Scope, ref: string, member: string | null, campaign: string | null) =>
  JSON.parse(psql(asService(`SELECT public.eats365_pos_stamp('${s.iid}', '${s.rid}', ${lit(member)}, '${saleKey(ref)}', ${lit(campaign)})`)))
const unstamp = (s: Scope, ref: string) =>
  JSON.parse(psql(asService(`SELECT public.eats365_pos_unstamp('${s.iid}', '${s.rid}', '${saleKey(ref)}')`)))
/** close + the stamp step, as the close route runs them. */
const bill = (t: Tenant, ref: string, amount = 120) => {
  close(t, ref, amount)
  return stamp(t, ref, t.mid, t.cid)
}
/** void + the unstamp step, as the void route runs them. */
const voidBill = (t: Tenant, ref: string) => {
  voidSale(t, ref)
  return unstamp(t, ref)
}

const cardCount = (t: Tenant) => Number(psql(`SELECT COALESCE(SUM(stamps_count), 0) FROM member_stamp_cards WHERE member_id = '${t.mid}' AND status = 'in_progress'`))
const cards = (t: Tenant) => psql(`SELECT string_agg(status || ':' || stamps_count, ',' ORDER BY created_at) FROM member_stamp_cards WHERE member_id = '${t.mid}'`)
const count = (t: Tenant, type: string) => Number(psql(`SELECT count(*) FROM events WHERE member_id = '${t.mid}' AND type = '${type}'`))
const points = (t: Tenant) => Number(psql(`SELECT points_balance FROM members WHERE id = '${t.mid}'`))
const staffScan = (t: Tenant, cap = 1) =>
  psql(asService(`SELECT out_outcome FROM public.apply_stamp('${t.rid}', '${t.mid}', '${t.cid}', '${randomUUID()}', ${cap})`))
const staffReverse = (t: Tenant) =>
  psql(asService(`SELECT out_outcome FROM public.reverse_stamp('${t.rid}', '${t.mid}', '${t.cid}', '${randomUUID()}')`))
const outcomeOf = (t: Tenant, ref: string) =>
  psql(`SELECT COALESCE(stamp_outcome, 'NULL') FROM pos_transactions WHERE pos_integration_id = '${t.iid}' AND external_transaction_id = '${saleKey(ref)}'`)
/** Stamps granted minus stamps taken back, for this member (all on today's HK date in a test run). */
const netStamps = (t: Tenant) => count(t, 'stamp') - count(t, 'stamp_reversal')
/** psql with a trigger that silently skips UPDATEs of this member's events of one type, all rolled back. */
const withSkippedEventUpdate = (t: Tenant, type: string, sql: string) => psql(`BEGIN;
  CREATE FUNCTION public.t107_skip_update() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RETURN NULL; END $f$;
  CREATE TRIGGER t107_skip_update BEFORE UPDATE ON events FOR EACH ROW
    WHEN (OLD.member_id = '${t.mid}' AND OLD.type = '${type}') EXECUTE FUNCTION public.t107_skip_update();
  SET ROLE service_role;
  DO $d$ BEGIN ${sql}; RAISE NOTICE 'no error'; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'raised: %', SQLERRM; END $d$;
  ROLLBACK;`)

d('AC-1 (R2): a paid bill for a known member adds 1 stamp under the shared daily cap', () => {
  it('close with member and final_price > 0 -> +1 on the stampable campaign; points as before', () => {
    const t = tenant()
    const out = bill(t, 'o-1', 120)
    expect(out).toMatchObject({ outcome: 'stamped', replay: false, campaign_id: t.cid, stamps_count: 1, stamps_required: 3, completed: false })
    expect(cardCount(t)).toBe(1)
    expect(points(t)).toBe(12)
  })

  it('no member / final_price 0 / no stampable campaign -> no stamp', () => {
    const t = tenant()
    close(t, 'guest', 120, null)
    expect(stamp(t, 'guest', t.mid, t.cid).outcome).toBe('no_member')
    close(t, 'zero', 0)
    expect(stamp(t, 'zero', t.mid, t.cid).outcome).toBe('no_amount')
    close(t, 'nocamp', 50)
    expect(stamp(t, 'nocamp', t.mid, null).outcome).toBe('no_campaign')
    expect(cardCount(t)).toBe(0)
    expect(count(t, 'stamp')).toBe(0)
  })

  it('a void that arrived before its close -> that close adds no stamp', () => {
    const t = tenant()
    expect(voidSale(t, 'early').outcome).toBe('pending')
    expect(unstamp(t, 'early').outcome).toBe('no_sale')
    expect(bill(t, 'early').outcome).toBe('voided')
    expect(cardCount(t)).toBe(0)
  })

  it('a same-day staff scan with cap 1 -> the bill adds none (and the reverse order too)', () => {
    const t = tenant()
    expect(staffScan(t)).toBe('stamped')
    expect(bill(t, 'after-scan').outcome).toBe('already_stamped_today')
    expect(cardCount(t)).toBe(1)

    const u = tenant()
    expect(bill(u, 'first').outcome).toBe('stamped')
    expect(staffScan(u)).toBe('already_stamped_today')
    expect(bill(u, 'second').outcome).toBe('already_stamped_today')
    expect(cardCount(u)).toBe(1)
  })

  it('S1 cap 1: a voided bill frees its own slot, so the re-rung bill the same day is stamped', () => {
    const t = tenant(50, 1)
    expect(bill(t, 'a').outcome).toBe('stamped')
    expect(voidBill(t, 'a').outcome).toBe('reversed')
    expect(cardCount(t)).toBe(0)
    expect(bill(t, 'b').outcome).toBe('stamped')
    expect(cardCount(t)).toBe(1)
    expect(voidBill(t, 'b').outcome).toBe('reversed')
    expect(bill(t, 'c').outcome).toBe('stamped')
    expect(cardCount(t)).toBe(1)
    expect(netStamps(t)).toBe(1)
    expect(bill(t, 'd').outcome).toBe('already_stamped_today')
    expect(staffScan(t)).toBe('already_stamped_today')
    // The voided stamps stay in the ledger for audit, each with its POS sale key.
    expect(count(t, 'stamp')).toBe(3)
    expect(psql(`SELECT string_agg(data_json->>'sale_key', ',' ORDER BY created_at, data_json->>'sale_key') FROM events
                  WHERE member_id = '${t.mid}' AND type = 'stamp'`)).toBe([saleKey('a'), saleKey('b'), saleKey('c')].sort().join(','))
  })

  it('S1: a staff reverse_stamp keeps its slot; a bill that was never stamped frees nothing', () => {
    const t = tenant(50, 1)
    expect(staffScan(t)).toBe('stamped')
    expect(staffReverse(t)).toBe('reversed')
    expect(bill(t, 'after-staff-fix').outcome).toBe('already_stamped_today')
    expect(staffScan(t)).toBe('already_stamped_today')
    expect(voidBill(t, 'after-staff-fix').outcome).toBe('not_stamped')
    expect(bill(t, 'next').outcome).toBe('already_stamped_today')
    expect(cardCount(t)).toBe(0)
  })

  it('S1 invariant: any mix of bills, voids, staff scans and staff reversals keeps net stamps <= cap', () => {
    for (const cap of [1, 2]) {
      const t = tenant(50, cap)
      let seed = 7 * cap
      const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
      const open: string[] = []
      for (let i = 0; i < 24; i++) {
        const op = next(4)
        if (op === 0) { bill(t, `p${cap}-${i}`); open.push(`p${cap}-${i}`) }
        else if (op === 1 && open.length) voidBill(t, open.splice(next(open.length), 1)[0])
        else if (op === 2) staffScan(t, cap)
        else if (cardCount(t) > 0) staffReverse(t)
        expect(cardCount(t)).toBeLessThanOrEqual(cap)
        expect(netStamps(t)).toBeLessThanOrEqual(cap)
        expect(netStamps(t)).toBe(cardCount(t))
      }
    }
  })

  it('cap 2 -> two bills the same day stamp twice, a third does not', () => {
    const t = tenant(5, 2)
    expect(bill(t, 'a').outcome).toBe('stamped')
    expect(bill(t, 'b').outcome).toBe('stamped')
    expect(bill(t, 'c').outcome).toBe('already_stamped_today')
    expect(cardCount(t)).toBe(2)
  })
})

d('AC-2 (R2): one stamp per (integration, sale reference)', () => {
  it('3 closes of the same reference -> 1 stamp, the later ones replay the decision', () => {
    const t = tenant(5, 3)
    expect(bill(t, 'dup').outcome).toBe('stamped')
    expect(close(t, 'dup', 120)).toEqual({ outcome: 'duplicate' })
    expect(stamp(t, 'dup', t.mid, t.cid)).toMatchObject({ outcome: 'stamped', replay: true })
    expect(close(t, 'dup', 120)).toEqual({ outcome: 'duplicate' })
    expect(stamp(t, 'dup', t.mid, t.cid)).toMatchObject({ outcome: 'stamped', replay: true })
    expect(cardCount(t)).toBe(1)
    expect(count(t, 'stamp')).toBe(1)
  })

  it('the stamp step never ran on the first close -> the retry (duplicate) adds exactly 1', () => {
    const t = tenant()
    close(t, 'missed', 120)
    expect(cardCount(t)).toBe(0)
    expect(close(t, 'missed', 120)).toEqual({ outcome: 'duplicate' })
    expect(stamp(t, 'missed', t.mid, t.cid)).toMatchObject({ outcome: 'stamped', replay: false })
    expect(stamp(t, 'missed', t.mid, t.cid)).toMatchObject({ outcome: 'stamped', replay: true })
    expect(cardCount(t)).toBe(1)
  })

  it('a capped bill stays capped: a later retry does not stamp', () => {
    const t = tenant()
    staffScan(t)
    expect(bill(t, 'capped').outcome).toBe('already_stamped_today')
    psql(`DELETE FROM events WHERE member_id = '${t.mid}' AND type = 'stamp'`) // as if a new day freed the slot
    expect(stamp(t, 'capped', t.mid, t.cid)).toMatchObject({ outcome: 'already_stamped_today', replay: true })
  })
})

d('AC-3 (R3): void reverses only that sale\'s stamp, once', () => {
  it('void -> card -1 with an audited reversal; a second void changes nothing', () => {
    const t = tenant(5, 2)
    bill(t, 'v1')
    bill(t, 'v2')
    expect(voidBill(t, 'v1')).toMatchObject({ outcome: 'reversed', stamps_count: 1 })
    expect(cardCount(t)).toBe(1)
    expect(count(t, 'stamp_reversal')).toBe(1)
    expect(voidBill(t, 'v1').outcome).toBe('already_reversed')
    expect(unstamp(t, 'v1').outcome).toBe('already_reversed')
    expect(cardCount(t)).toBe(1)
    expect(count(t, 'stamp_reversal')).toBe(1)
  })

  it('a close retry after the void never re-stamps', () => {
    const t = tenant()
    bill(t, 'vr')
    voidBill(t, 'vr')
    expect(close(t, 'vr', 120)).toEqual({ outcome: 'duplicate' })
    expect(stamp(t, 'vr', t.mid, t.cid).outcome).toBe('reversed')
    expect(cardCount(t)).toBe(0)
  })

  it('void of an unknown reference, or of another integration\'s reference -> nothing changes', () => {
    const t = tenant(), other = tenant()
    bill(t, 'mine')
    expect(unstamp(t, 'nobody').outcome).toBe('no_sale')
    expect(unstamp({ iid: other.iid, rid: other.rid }, 'mine').outcome).toBe('no_sale')
    expect(unstamp({ iid: other.iid, rid: t.rid }, 'mine').outcome).toBe('no_sale')
    expect(unstamp({ iid: t.iid, rid: other.rid }, 'mine').outcome).toBe('no_sale')
    expect(cardCount(t)).toBe(1)
    expect(count(t, 'stamp_reversal')).toBe(0)
  })

  it('void after the card completed -> stamp and card kept', () => {
    const t = tenant(1)
    expect(bill(t, 'done')).toMatchObject({ outcome: 'stamped', completed: true })
    expect(voidBill(t, 'done').outcome).toBe('card_completed')
    expect(cards(t)).toBe('completed:1')
    expect(count(t, 'stamp_reversal')).toBe(0)
  })

  it('M6: void when the stamp event or the card is gone -> not_stamped, nothing changes', () => {
    const t = tenant(5, 2)
    bill(t, 'gone-event')
    psql(`DELETE FROM events WHERE member_id = '${t.mid}' AND type = 'stamp' AND data_json->>'sale_key' = '${saleKey('gone-event')}'`)
    expect(voidBill(t, 'gone-event').outcome).toBe('not_stamped')
    const u = tenant(5, 2)
    bill(u, 'gone-card')
    psql(`DELETE FROM member_stamp_cards WHERE member_id = '${u.mid}'`)
    expect(voidBill(u, 'gone-card').outcome).toBe('not_stamped')
    expect(count(t, 'stamp_reversal') + count(u, 'stamp_reversal')).toBe(0)
  })

  it('refund leaves stamps unchanged', () => {
    const t = tenant()
    bill(t, 'rf', 200)
    expect(refund(t, 'r-1', 'rf', 200).outcome).toBe('reversed')
    expect(cardCount(t)).toBe(1)
    expect(count(t, 'stamp_reversal')).toBe(0)
  })
})

d('AC-4 (R1, R4): POS actor, tenant re-check, service_role only', () => {
  it('stamp and reversal events: actor NULL, data with source eats365, integration id and sale key', () => {
    const t = tenant()
    bill(t, 'ev')
    voidBill(t, 'ev')
    const rows = psql(`SELECT type || '|' || (actor_user_id IS NULL) || '|' || COALESCE(source, '-') || '|' || (data_json->>'source') || '|' ||
                         (data_json->>'pos_integration_id') || '|' || (data_json->>'sale_key') || '|' || (data_json ? 'card_id')
                       FROM events WHERE member_id = '${t.mid}' ORDER BY type`).split('\n')
    expect(rows).toEqual([
      `stamp|true|eats365|eats365|${t.iid}|${saleKey('ev')}|true`,
      `stamp_reversal|true|eats365|eats365|${t.iid}|${saleKey('ev')}|true`,
    ])
  })

  it('B\'s member through A\'s integration -> no stamp', () => {
    const a = tenant(), b = tenant()
    close(a, 'cross', 120)
    expect(stamp(a, 'cross', b.mid, b.cid).outcome).toBe('no_member')
    expect(stamp({ iid: a.iid, rid: b.rid }, 'cross', b.mid, b.cid).outcome).toBe('no_sale')
    expect(() => stamp(a, 'cross', a.mid, b.cid)).toThrow(/campaign/)
    expect(cardCount(a) + cardCount(b)).toBe(0)
  })

  it('M1: the stamp event tag matching 0 rows raises, and the sale stays undecided for the retry', () => {
    const t = tenant()
    close(t, 'm1', 120)
    expect(() => withSkippedEventUpdate(t, 'stamp',
      `PERFORM public.eats365_pos_stamp('${t.iid}', '${t.rid}', '${t.mid}', '${saleKey('m1')}', '${t.cid}')`)).toThrow(/raised: .*tag/)
    expect(outcomeOf(t, 'm1')).toBe('NULL')
    expect(cardCount(t)).toBe(0)
    expect(stamp(t, 'm1', t.mid, t.cid)).toMatchObject({ outcome: 'stamped', replay: false })
  })

  it('M1: the reversal event tag matching 0 rows raises, and the stamp stays', () => {
    const t = tenant()
    bill(t, 'm1v')
    voidSale(t, 'm1v')
    expect(() => withSkippedEventUpdate(t, 'stamp_reversal',
      `PERFORM public.eats365_pos_unstamp('${t.iid}', '${t.rid}', '${saleKey('m1v')}')`)).toThrow(/raised: .*tag/)
    expect(outcomeOf(t, 'm1v')).toBe('stamped')
    expect(cardCount(t)).toBe(1)
    expect(unstamp(t, 'm1v').outcome).toBe('reversed')
  })

  it('M3: pos_transactions.stamp_event_id has a partial index', () => {
    expect(psql(`SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pos_transactions'
                  AND indexdef LIKE '%(stamp_event_id)%' AND indexdef LIKE '%stamp_event_id IS NOT NULL%'`)).toBe('1')
  })

  it('the new RPCs are not executable by anon or authenticated', () => {
    for (const fn of ['eats365_pos_stamp(uuid, uuid, uuid, text, uuid)', 'eats365_pos_unstamp(uuid, uuid, text)']) {
      expect(psql(`SELECT has_function_privilege('authenticated', 'public.${fn}', 'EXECUTE') || '|' ||
                          has_function_privilege('anon', 'public.${fn}', 'EXECUTE') || '|' ||
                          has_function_privilege('service_role', 'public.${fn}', 'EXECUTE')`)).toBe('false|false|true')
    }
  })
})
