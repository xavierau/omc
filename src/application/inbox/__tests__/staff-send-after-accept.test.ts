// INBOX-001 W2c F5 (code review 2026-12-10, finding 5): once the provider accepted a staff message, the
// API never answers with an error that leads staff to send again, and the message is in the thread. The
// staff row is written before the provider call (pending) and finished after it; a finishing write that
// throws or matches nothing is logged (ids only) and the send still answers ok. A write that fails BEFORE
// the provider call stops the send (no provider call), so staff may safely send again.
import { describe, it, expect, beforeEach } from 'vitest'
import { fakeStaffInbox, type FakeConversation, type FakeStaffInbox } from '@/test-utils/fake-staff-inbox'
import { sendStaffText } from '../send-staff-message'
import { retryStaffMessage } from '../staff-inbox-actions'
import { InboxRequestError } from '../staff-inbox-types'

const R = 'aaaaaaaa-0000-4000-8000-00000000000a'
const actor = { userId: 'cccccccc-0000-4000-8000-00000000000c', restaurantId: R }

let world: FakeStaffInbox
let conv: FakeConversation
const staffRows = () => world.messages.filter((m) => m.conversationId === conv.id && m.kind === 'out')

beforeEach(() => {
  world = fakeStaffInbox()
  // INBOX-002: the actor already holds the conversation, so a send audits only itself (the claim row is R5's test).
  conv = world.addConversation(R, { assignedUserId: actor.userId })
})

describe('AC-F5 a staff message the provider accepted is never reported as failed', () => {
  for (const fault of ['throw', 'null'] as const) {
    it(`AC-F5 the finishing write ${fault === 'throw' ? 'throws' : 'matches nothing'} → ok, the message is in the thread, one provider call, one audit row`, async () => {
      world.postSendWrite = fault
      const outcome = await sendStaffText(world.deps, actor, conv.id, '今晚8點有位。')
      expect(outcome.ok).toBe(true)
      expect(outcome.code).toBeNull()
      expect(outcome.message).toMatchObject({ direction: 'out', author: 'staff', text: '今晚8點有位。', status: 'sent', retryable: false })
      expect(world.calls).toHaveLength(1)
      expect(staffRows()).toHaveLength(1)
      expect(staffRows()[0].id).toBe(outcome.message.id)
      expect(world.audit.map((a) => a.action)).toEqual(['inbox.send_text'])
      const failure = world.logs.find((l) => l.event === 'inbox.staff_send_finish_failed')
      expect(failure?.data).toMatchObject({ restaurantId: R, conversationId: conv.id, messageId: outcome.message.id })
      expect(JSON.stringify(world.logs)).not.toContain('今晚8點')
      expect(JSON.stringify(world.logs)).not.toContain(conv.phoneE164.slice(1))
    })
  }

  it('AC-F5 the row is written before the provider call (pending), then finished as sent with the provider id', async () => {
    let release: () => void = () => undefined
    world.gate = new Promise<void>((r) => (release = r))
    const sending = sendStaffText(world.deps, actor, conv.id, 'hi')
    await new Promise((r) => setTimeout(r, 0))
    expect(staffRows().map((m) => m.status)).toEqual(['pending'])
    release()
    const outcome = await sending
    expect(staffRows().map((m) => [m.status, m.providerMessageId?.startsWith('wamid.')])).toEqual([['sent', true]])
    expect(outcome.ok).toBe(true)
  })

  it('AC-F5 a message left pending by a failed finishing write cannot be retried from another tab (no second provider call)', async () => {
    world.postSendWrite = 'throw'
    const outcome = await sendStaffText(world.deps, actor, conv.id, 'hi')
    world.postSendWrite = 'ok'
    const second = retryStaffMessage(world.deps, actor, conv.id, outcome.message.id)
    await expect(second).rejects.toMatchObject({ status: 409, code: 'not_retryable' })
    expect(world.calls).toHaveLength(1)
  })

  it('AC-F5 the pre-send write fails → the request fails BEFORE any provider call (a resend is safe)', async () => {
    world.deps.store.recordStaffSend = async () => {
      throw new Error('inbox.record_staff_send failed: 08006')
    }
    await expect(sendStaffText(world.deps, actor, conv.id, 'hi')).rejects.toThrow('08006')
    expect(world.calls).toHaveLength(0)
  })

  it('AC-F5 a foreign conversation is a 404 before any provider call', async () => {
    const other = world.addConversation('bbbbbbbb-0000-4000-8000-00000000000b')
    await expect(sendStaffText(world.deps, actor, other.id, 'hi')).rejects.toBeInstanceOf(InboxRequestError)
    expect(world.calls).toHaveLength(0)
  })

  it('AC-F5 a provider refusal is stored failed with its error and is retryable (unchanged)', async () => {
    world.results.push({ ok: false, kapsoMessageId: null, raw: null, error: { title: '131026 Message undeliverable' } })
    const outcome = await sendStaffText(world.deps, actor, conv.id, 'hi')
    expect(outcome).toMatchObject({ ok: false, code: 'send_failed' })
    expect(outcome.message).toMatchObject({ status: 'failed', retryable: true })
    expect(staffRows().map((m) => m.status)).toEqual(['failed'])
    expect(world.audit.map((a) => a.action)).toEqual(['inbox.send_failed'])
  })

  it('AC-F5 retry: the provider accepted, then the retry result write throws → ok, not a 500', async () => {
    const failed = world.addMessage(conv, { kind: 'out', automated: false, status: 'failed', statusError: '131000 Something went wrong', body: world.keyring.seal('再試'), authorUserId: actor.userId })
    world.postSendWrite = 'throw'
    const outcome = await retryStaffMessage(world.deps, actor, conv.id, failed.id)
    expect(outcome).toMatchObject({ ok: true, code: null })
    expect(outcome.message).toMatchObject({ status: 'sent', retryable: false })
    expect(world.calls).toHaveLength(1)
    expect(world.audit.map((a) => a.action)).toEqual(['inbox.retry'])
  })

  it('AC-F5 double click on one failed message → one provider call (R14, unchanged)', async () => {
    const failed = world.addMessage(conv, { kind: 'out', automated: false, status: 'failed', statusError: '131000 x', body: world.keyring.seal('x'), authorUserId: actor.userId })
    let release: () => void = () => undefined
    world.gate = new Promise<void>((r) => (release = r))
    const first = retryStaffMessage(world.deps, actor, conv.id, failed.id)
    const second = retryStaffMessage(world.deps, actor, conv.id, failed.id).catch((e: InboxRequestError) => e.code)
    await new Promise((r) => setTimeout(r, 0))
    release()
    expect((await first).ok).toBe(true)
    expect(await second).toBe('retry_in_progress')
    expect(world.calls).toHaveLength(1)
  })
})
