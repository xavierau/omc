/**
 * BOOK-016 (threat R71, R73, R75): the link-state store, the link audit row and
 * the account replace run unmocked through supabase-js and a real PostgREST
 * over a scratch database (001..098 + 100), so the table, its single-use
 * consume and the column shapes are proven, not assumed (memory: fakes hid
 * schema mismatch). Same harness as book017-refund-failure-postgrest.db.test.ts:
 *
 *   <scratch-db.sh up && rest> (a copy of scripts/book-017/scratch-db.sh on ports 55536/55537)
 *   RUN_DB_TESTS=1 BOOK016_POSTGREST_URL=http://127.0.0.1:55537 \
 *     BOOK016_POSTGREST_JWT_SECRET=<printed by the script> PGPORT=55536 \
 *     npx vitest run src/infrastructure/supabase/__tests__/book016-link-postgrest.db.test.ts
 *
 * Cleanup deletes only the restaurants and audit rows this run created.
 */
import { execFileSync } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { paymentLinkAudit, paymentLinkStateStore } from '@/infrastructure/supabase/repositories/payment-link-repository'
import { merchantPaymentAccountStore } from '@/infrastructure/supabase/repositories/merchant-payment-account-store'
import { hashLinkState, mintLinkState } from '@/domain/services/payment-link-state'

const REST = process.env.BOOK016_POSTGREST_URL
const SECRET = process.env.BOOK016_POSTGREST_JWT_SECRET
const d = process.env.RUN_DB_TESTS === '1' && REST && SECRET ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '55536', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

const b64 = (v: object | string) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
function serviceRoleJwt(secret: string): string {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 3600 })}`
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`
}

const ADMIN = '7c0f4a3e-0000-4000-8000-0000000016aa'
let server: http.Server
let rid: string
let other: string

function restaurant(): string {
  const id = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${id}', 'BOOK-016 smoke', 'book016-smoke-${id}', '+85230000016')`)
  return id
}

d('BOOK-016: link state, audit and account replace through a real PostgREST', () => {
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
    rid = restaurant()
    other = restaurant()
  })

  afterAll(async () => {
    for (const id of [rid, other].filter(Boolean)) {
      psql(`DELETE FROM admin_audit_logs WHERE action = 'payment_account.linked' AND details->>'restaurant_id' = '${id}'`)
      psql(`DELETE FROM restaurants WHERE id = '${id}'`)
    }
    await new Promise<void>((resolve) => server?.close(() => resolve()))
  })

  it('R71: a state is stored by hash only and consumed exactly once, even when two returns race', async () => {
    const state = mintLinkState()
    const now = new Date()
    await paymentLinkStateStore.create({
      stateHash: hashLinkState(state), userId: ADMIN, restaurantId: rid, providerCode: 'stripe', createdAt: now, expiresAt: new Date(now.getTime() + 600_000),
    })
    expect(psql(`SELECT count(*) FROM payment_link_states WHERE state_hash = '${state}'`)).toBe('0')
    expect(psql(`SELECT user_id || '|' || provider_code FROM payment_link_states WHERE state_hash = '${hashLinkState(state)}'`)).toBe(`${ADMIN}|stripe`)
    const both = await Promise.all([paymentLinkStateStore.consume(hashLinkState(state), now), paymentLinkStateStore.consume(hashLinkState(state), now)])
    const won = both.filter(Boolean)
    expect(won).toHaveLength(1)
    expect(won[0]).toEqual({ userId: ADMIN, restaurantId: rid, providerCode: 'stripe', expiresAt: new Date(now.getTime() + 600_000) })
    expect(await paymentLinkStateStore.consume(hashLinkState(state), now)).toBeNull()
    expect(await paymentLinkStateStore.consume(hashLinkState(mintLinkState()), now)).toBeNull()
  })

  it('a new start sweeps attempts that lapsed over a day ago', async () => {
    const old = hashLinkState(mintLinkState())
    psql(`INSERT INTO payment_link_states (state_hash, user_id, restaurant_id, provider_code, expires_at, created_at)
          VALUES ('${old}', '${ADMIN}', '${rid}', 'stripe', now() - interval '2 days', now() - interval '2 days 10 minutes')`)
    const now = new Date()
    await paymentLinkStateStore.create({
      stateHash: hashLinkState(mintLinkState()), userId: ADMIN, restaurantId: rid, providerCode: 'stripe', createdAt: now, expiresAt: new Date(now.getTime() + 600_000),
    })
    expect(psql(`SELECT count(*) FROM payment_link_states WHERE state_hash = '${old}'`)).toBe('0')
  })

  it('R73: the audit row lands in admin_audit_logs with the actor, restaurant and provider account id', async () => {
    const at = new Date('2026-12-02T10:00:00Z')
    await paymentLinkAudit.record({ userId: ADMIN, restaurantId: rid, accountId: randomUUID(), providerCode: 'stripe', providerAccountId: 'acct_016_audit', at })
    expect(
      psql(`SELECT user_id || '|' || resource_type || '|' || (details->>'provider_account_id') || '|' || (created_at = '${at.toISOString()}')
            FROM admin_audit_logs WHERE action = 'payment_account.linked' AND details->>'restaurant_id' = '${rid}'`)
    ).toBe(`${ADMIN}|merchant_payment_account|acct_016_audit|true`)
  })

  it('replaceUnlessActive: a pending row takes the linked account (back to pending, last_webhook_at cleared); an active row is never replaced', async () => {
    const row = await merchantPaymentAccountStore.link({ restaurantId: rid, providerCode: 'stripe', providerAccountId: 'acct_016_created' })
    psql(`UPDATE merchant_payment_accounts SET last_webhook_at = now() WHERE id = '${row.id}'`)
    const replaced = await merchantPaymentAccountStore.replaceUnlessActive({ restaurantId: rid, accountId: row.id, providerAccountId: 'acct_016_linked' })
    expect(replaced).toMatchObject({ id: row.id, providerAccountId: 'acct_016_linked', status: 'pending' })
    expect(psql(`SELECT last_webhook_at IS NULL FROM merchant_payment_accounts WHERE id = '${row.id}'`)).toBe('t')
    expect(await merchantPaymentAccountStore.replaceUnlessActive({ restaurantId: other, accountId: row.id, providerAccountId: 'acct_016_x' })).toBeNull()

    psql(`UPDATE merchant_payment_accounts SET status = 'active', charges_enabled = true, currency = 'HKD' WHERE id = '${row.id}'`)
    expect(await merchantPaymentAccountStore.replaceUnlessActive({ restaurantId: rid, accountId: row.id, providerAccountId: 'acct_016_y' })).toBeNull()
    expect(psql(`SELECT provider_account_id FROM merchant_payment_accounts WHERE id = '${row.id}'`)).toBe('acct_016_linked')
  })

  it('R75 / threat A4: an account another restaurant holds cannot be put on this restaurant’s row (throws, nothing changed)', async () => {
    const mine = await merchantPaymentAccountStore.link({ restaurantId: other, providerCode: 'stripe', providerAccountId: 'acct_016_mine' })
    await expect(
      merchantPaymentAccountStore.replaceUnlessActive({ restaurantId: other, accountId: mine.id, providerAccountId: 'acct_016_linked' })
    ).rejects.toThrow(/replaceUnlessActivePaymentAccount/)
    expect(psql(`SELECT provider_account_id FROM merchant_payment_accounts WHERE id = '${mine.id}'`)).toBe('acct_016_mine')
  })
})
