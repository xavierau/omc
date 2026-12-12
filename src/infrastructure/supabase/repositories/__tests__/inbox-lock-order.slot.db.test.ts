/**
 * INBOX-002 W1 r2 F1 on REAL Postgres (code review PR #281): lock order.
 * finish_inbox_staff_send and finish_inbox_retry used to UPDATE the message
 * first (whose trigger upserts the conversation's live-signal row S) and the
 * conversation (row C) second; every other writer takes C, then S. Two such
 * transactions on one conversation deadlock (40P01). Migration 115 makes both
 * finishers lock C first.
 *
 * The forced tests hold C in a transaction that then runs the other writer
 * (mark read, inbound, assign), and start the finisher while C is held: under
 * the old order the finisher takes S and waits for C while the holder waits
 * for S. The stress test runs the four writers in parallel on fresh
 * conversations many times.
 *
 *   . ./.env.worktree && sh scripts/inbox-slot-db.sh up
 *   RUN_SLOT_DB_TESTS=1 INBOX_SLOT_PG_PORT=$((55002 + WT_SLOT * 10)) \
 *     npx vitest run src/infrastructure/supabase/repositories/__tests__/inbox-lock-order.slot.db.test.ts
 *
 * Fake data only (+999 phones); cleanup deletes only the rows this run created.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { RUN_SLOT_DB, slotSql, slotSqlAs } from '@/test-utils/slot-pg'

const d = RUN_SLOT_DB ? describe : describe.skip

const A = randomUUID()
const X = randomUUID()
const Y = randomUUID()
const fakePhone = () => `+999${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`
const svc = (q: string) => slotSqlAs('service_role', q)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function inbound(phone = fakePhone()) {
  const row = await svc(`SELECT conversation_id || '|' || message_id FROM record_inbox_inbound('${A}', '${phone}', 'Diner', 'wamid.${randomUUID()}', now(), 'text', 'eA==', 'k1')`)
  const [conversationId, messageId] = row.split('|')
  return { conversationId, messageId, phone }
}

/** A first reply (handover not set yet), pending, ready for finish_inbox_staff_send. */
async function pendingFirstReply() {
  const seed = await inbound()
  const outId = await svc(`SELECT record_inbox_staff_send('${A}', '${seed.conversationId}', '${X}', now(), NULL, 'text', 'eA==', 'k1', NULL, 'pending', NULL)`)
  return { ...seed, outId, finish: `SELECT finish_inbox_staff_send('${A}', '${outId}', 'sent', 'wamid.${randomUUID()}', NULL)` }
}

/** A failed first reply under a retry claim, ready for finish_inbox_retry. */
async function claimedRetry() {
  const seed = await inbound()
  const outId = await svc(`SELECT record_inbox_staff_send('${A}', '${seed.conversationId}', '${X}', now(), NULL, 'text', 'eA==', 'k1', NULL, 'failed', '131000 x')`)
  const claimedAt = await svc(`SELECT claimed_at FROM claim_inbox_retry('${A}', '${seed.conversationId}', '${outId}')`)
  return { ...seed, outId, finish: `SELECT finish_inbox_retry('${A}', '${outId}', '${claimedAt}', 'sent', 'wamid.${randomUUID()}', NULL)` }
}

type Seed = { conversationId: string; messageId: string; phone: string }
const OTHER_WRITERS: Record<string, (s: Seed) => string> = {
  mark_inbox_read: (s) => `SELECT mark_inbox_read('${A}', '${s.conversationId}', '${s.messageId}')`,
  record_inbox_inbound: (s) => `SELECT 1 FROM record_inbox_inbound('${A}', '${s.phone}', 'Diner', 'wamid.${randomUUID()}', now(), 'text', 'eA==', 'k1')`,
  inbox_assign_conversation: (s) => `SELECT 1 FROM inbox_assign_conversation('${A}', '${s.conversationId}', '${Y}')`,
}

const errorsOf = (results: PromiseSettledResult<unknown>[]) =>
  results.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => String(r.reason?.message ?? r.reason))

d('INBOX-002 F1 lock order: the finishers take the conversation before the live-signal row', { timeout: 300_000 }, () => {
  beforeAll(async () => {
    await slotSql(`INSERT INTO auth.users (id) VALUES ('${X}'), ('${Y}')`)
    await slotSql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${A}', 'INBOX-002 F1', 'inbox002-f1-${A}', '+85230000000')`)
    await slotSql(`INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('${A}', 'INBOX-002 F1 test')`)
    await slotSql(`INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES ('${X}', '${A}', 'staff'), ('${Y}', '${A}', 'staff')`)
  })

  afterAll(async () => {
    await slotSql(`DELETE FROM restaurants WHERE id = '${A}'`)
    await slotSql(`DELETE FROM auth.users WHERE id IN ('${X}', '${Y}')`)
  })

  for (const [finisher, setup] of [['finish_inbox_staff_send', pendingFirstReply], ['finish_inbox_retry', claimedRetry]] as const) {
    for (const [writer, query] of Object.entries(OTHER_WRITERS)) {
      it(`F1 forced: ${writer} holding the conversation while ${finisher} runs → both commit, no 40P01`, async () => {
        const seed = await setup()
        const holder = slotSql(`BEGIN; SELECT 1 FROM inbox_conversations WHERE id = '${seed.conversationId}' FOR UPDATE; SELECT pg_sleep(0.6); ${query(seed)}; COMMIT;`)
        await sleep(200)
        const finish = svc(seed.finish)
        expect(errorsOf(await Promise.allSettled([holder, finish]))).toEqual([])
        expect(await slotSql(`SELECT status || '|' || coalesce(handoff_reason, 'none') FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id WHERE m.id = '${seed.outId}'`)).toBe('sent|staff_reply')
      })
    }
  }

  it('F1 stress: 40 rounds of first-reply finish + mark read + inbound + assign in parallel on one conversation → zero 40P01', async () => {
    const errors: string[] = []
    for (let round = 0; round < 40; round++) {
      const seed = round % 2 === 0 ? await pendingFirstReply() : await claimedRetry()
      const results = await Promise.allSettled([svc(seed.finish), ...Object.values(OTHER_WRITERS).map((q) => svc(q(seed)))])
      errors.push(...errorsOf(results))
    }
    expect(errors.filter((e) => /deadlock/i.test(e))).toEqual([])
    expect(errors).toEqual([])
  })
})
