// INBOX-001 W2 AC-RACE (owner O1, W1 handoff unverified #2): a reply job that
// was enqueued before the conversation was handed over to staff sends nothing.
// The worker re-reads inbox handover immediately before every send; the only
// exception is a handover this run's own handoff_to_staff tool started (its
// reply announces it).
import { describe, it, expect } from 'vitest'
import { processAgentReply } from '@/application/agent/process-agent-reply'
import type { AgentReplyJob } from '@/application/agent/admit-inbound-for-agent'
import { FakeAgentModel, failedModel, okModel, workerHarness, type WorkerHarness } from '@/application/__tests__/agent-fakes'

const R = 'rest-a'
const PHONE = '+85291234567'
const KEY = { restaurantId: R, phone: PHONE }

/** The worker with an inbox handover flag the test flips (W1's isHandoverActive, as agentWorkerDeps wires it). */
function harness(options: Parameters<typeof workerHarness>[0] = {}) {
  const h = workerHarness(options)
  const handover = { value: false, reads: 0 }
  h.deps.inboxHandoverActive = async (key) => {
    handover.reads += 1
    expect(key).toEqual(KEY)
    return handover.value
  }
  return { h, handover }
}

async function enqueuedJob(h: WorkerHarness, admittedMode: AgentReplyJob['admittedMode'] = 'auto'): Promise<AgentReplyJob> {
  h.store.seed({ restaurant_id: R, phone: PHONE, role: 'user', text: '我想改訂位', wamid: 'wamid.in.1' })
  return { restaurantId: R, phone: PHONE, messageRowId: (await h.store.latestUserMessageId(KEY)) as string, admittedMode }
}

describe('AC-RACE agent worker re-checks inbox handover before it sends', () => {
  it('AC-RACE handover set after enqueue, before the job runs → no reply, no menu', async () => {
    const { h, handover } = harness()
    const job = await enqueuedJob(h)
    handover.value = true
    await processAgentReply(h.deps, job)
    expect(h.sends).toEqual([])
    expect(h.fallbacks).toEqual([])
  })

  it('AC-RACE staff take over while the model is answering → the answer is not sent, no menu', async () => {
    const { h, handover } = harness({
      model: new FakeAgentModel([
        async () => {
          handover.value = true
          return okModel('We open at 11am.')
        },
      ]),
    })
    const job = await enqueuedJob(h)
    expect(await processAgentReply(h.deps, job)).toBe('skipped')
    expect(h.sends).toEqual([])
    expect(h.fallbacks).toEqual([])
    expect(h.logs.find((l) => l.event === 'agent.reply')?.data.reason).toBe('inbox_handover')
  })

  it('AC-RACE a model failure during handover sends neither the handoff reply nor the menu', async () => {
    const { h, handover } = harness({ config: { failureAction: 'handoff' }, model: new FakeAgentModel([failedModel('timeout')]) })
    const job = await enqueuedJob(h)
    handover.value = true
    await processAgentReply(h.deps, job)
    expect(h.sends).toEqual([])
    expect(h.fallbacks).toEqual([])
  })

  it('AC-RACE no handover → the reply goes out as before (one read before the send)', async () => {
    const { h, handover } = harness()
    const job = await enqueuedJob(h)
    expect(await processAgentReply(h.deps, job)).toBe('sent')
    expect(h.sends).toHaveLength(1)
    expect(handover.reads).toBeGreaterThan(0)
  })

  it("AC-RACE this run's own handoff_to_staff still sends its reply (it announces the handover)", async () => {
    const { h, handover } = harness({
      model: new FakeAgentModel([
        async (req) => {
          await req.executeTool('handoff_to_staff', {})
          return okModel('Staff will follow up.', ['handoff_to_staff'])
        },
      ]),
    })
    h.deps.handOverToInbox = async () => {
      handover.value = true // the worker's agentInboxHandover sets inbox handover 'agent' (auto runs)
    }
    const job = await enqueuedJob(h)
    expect(await processAgentReply(h.deps, job)).toBe('sent')
    expect(h.sends.map((s) => s.text.split('\n')[0])).toEqual(['Staff will follow up.'])
  })

  it('AC-RACE a failed handover read lets the reply go out (threat O4, as the webhook gate)', async () => {
    const { h } = harness()
    h.deps.inboxHandoverActive = async () => {
      throw new Error('inbox.handover_read failed: 57014')
    }
    const job = await enqueuedJob(h)
    expect(await processAgentReply(h.deps, job)).toBe('sent')
    expect(h.sends).toHaveLength(1)
  })
})

// INBOX-001 W2c F1 (review 1): handoff_to_staff hands the conversation to staff in the inbox only when
// the run's effective mode is auto. A shadow run sends nothing to the diner, so it keeps writing only
// the agent's own silence row, as before the PR; the real bot keeps answering.
describe('F1 handoff_to_staff sets inbox handover only in auto', () => {
  function handoffHarness(mode: 'shadow' | 'auto', admittedMode: AgentReplyJob['admittedMode']) {
    const h = workerHarness({
      config: { mode, enabledTools: ['handoff_to_staff'] },
      model: new FakeAgentModel([
        async (req) => {
          await req.executeTool('handoff_to_staff', {})
          return okModel('Staff will follow up.', ['handoff_to_staff'])
        },
      ]),
    })
    const silences: string[] = []
    const silenceUntil = h.deps.silences.silenceUntil.bind(h.deps.silences)
    h.deps.silences.silenceUntil = async (key, until) => {
      silences.push(`${key.restaurantId}|${key.phone}`)
      await silenceUntil(key, until)
    }
    const handovers: string[] = []
    h.deps.handOverToInbox = async (key) => {
      handovers.push(`${key.restaurantId}|${key.phone}`)
    }
    return { h, silences, handovers, admittedMode }
  }

  it('F1 shadow run → the agent silence row is written, inbox handover is NOT set, nothing is sent', async () => {
    const { h, silences, handovers } = handoffHarness('shadow', 'shadow')
    const job = await enqueuedJob(h, 'shadow')
    expect(await processAgentReply(h.deps, job)).toBe('shadow_draft')
    expect(silences).toEqual([`${R}|${PHONE}`])
    expect(handovers).toEqual([])
    expect(h.sends).toEqual([])
  })

  it('F1 admitted under auto but the tenant is in shadow now → effective shadow, no inbox handover', async () => {
    const { h, silences, handovers } = handoffHarness('shadow', 'auto')
    const job = await enqueuedJob(h, 'auto')
    await processAgentReply(h.deps, job)
    expect(silences).toEqual([`${R}|${PHONE}`])
    expect(handovers).toEqual([])
  })

  it('F1 auto run → agent silence row and inbox handover (unchanged); the reply announcing it is sent', async () => {
    const { h, silences, handovers } = handoffHarness('auto', 'auto')
    const job = await enqueuedJob(h, 'auto')
    expect(await processAgentReply(h.deps, job)).toBe('sent')
    expect(silences).toEqual([`${R}|${PHONE}`])
    expect(handovers).toEqual([`${R}|${PHONE}`])
    expect(h.sends).toHaveLength(1)
  })
})
