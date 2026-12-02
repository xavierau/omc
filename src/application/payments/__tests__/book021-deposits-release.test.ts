// BOOK-021 (spec AC-2..AC-4; threat R76, R78): the switch reaches the deposit
// code in ONE place for new deposits (the channels' account reader) and the
// public routes through one in-flight check. The composition roots are
// imported for real (only the repositories and the switch are stubbed), so a
// channel wired around the gate fails here.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { MerchantPaymentAccount } from '@/domain/entities/merchant-payment-account'
import { DEPOSIT_TRANSITIONS, NON_FINAL_DEPOSIT_STATUSES, type DepositStatus } from '@/domain/entities/booking-deposit'
import { FakeAccounts, memoryLog } from '@/test-utils/fake-booking-deposit'

const ON = 'a1b2c3d4-0000-4000-8000-000000000001'
const OFF = 'a1b2c3d4-0000-4000-8000-000000000002'
const active = (restaurantId: string): MerchantPaymentAccount => ({
  id: `acc-${restaurantId}`, restaurantId, providerCode: 'stripe', providerAccountId: 'acct_1', status: 'active', chargesEnabled: true, currency: 'HKD', restrictionReason: null,
})

const state = vi.hoisted(() => ({ on: new Set<string>(), hasNonFinal: vi.fn() }))
vi.mock('@/infrastructure/config/deposits-switch', () => ({
  depositsEnabledFor: (id: string) => state.on.has(id),
  depositsEnabledAnywhere: () => state.on.size > 0,
}))
vi.mock('@/infrastructure/supabase/repositories/merchant-payment-account-repository', () => ({
  merchantPaymentAccountReader: { findForRestaurant: vi.fn(async (id: string) => active(id)) },
  findPaymentAccountForRestaurant: vi.fn(async (id: string) => active(id)),
}))
vi.mock('@/infrastructure/supabase/repositories/booking-deposit-repository', async (original) => ({
  ...(await original<object>()),
  depositActivityReader: { hasNonFinal: state.hasNonFinal },
}))

import { depositGatedAccounts, depositSurfaceOpen, withoutDepositTemplate } from '../deposits-release'
import { bookingPageDepositDeps, depositChannelPorts, paymentsSurfaceOpen, paymentWebhookDeps, depositDecisionDeps, handRefundDeps } from '../payment-deps'
import {
  agentBookingSettingsDeps,
  agentOpenApiDeps,
  createAgentBookingDeps,
  staffBookingDeps,
  submitBookingDeps,
  verifyAgentBookingDeps,
} from '@/application/booking/booking-deps'
import { agentWorkerDeps } from '@/application/agent/agent-deps'

beforeEach(() => {
  state.on = new Set([ON])
  state.hasNonFinal.mockReset().mockResolvedValue(false)
})

describe('depositGatedAccounts: the one "deposit or not" decision point', () => {
  it('off -> no account (every channel then books without a deposit); on -> the stored account, unchanged', async () => {
    const accounts = new FakeAccounts()
    const stored = accounts.set({ restaurantId: OFF })
    accounts.set({ restaurantId: ON })
    const gated = depositGatedAccounts(accounts, (id) => id === ON)
    expect(await gated.findForRestaurant(OFF)).toBeNull()
    expect((await gated.findForRestaurant(ON))?.restaurantId).toBe(ON)
    expect(await accounts.findForRestaurant(OFF)).toEqual(stored)
  })

  it('off -> the account store is not even read', async () => {
    const accounts = new FakeAccounts()
    const find = vi.spyOn(accounts, 'findForRestaurant')
    await depositGatedAccounts(accounts, () => false).findForRestaurant(OFF)
    expect(find).not.toHaveBeenCalled()
  })
})

describe('the composition roots wire every new-deposit channel through the gate (BOOK-014 Integration Map)', () => {
  it('depositChannelPorts and the /b page plan read no account for an off restaurant', async () => {
    expect(await depositChannelPorts.accounts.findForRestaurant(OFF)).toBeNull()
    expect(await bookingPageDepositDeps().accounts.findForRestaurant(OFF)).toBeNull()
    expect((await depositChannelPorts.accounts.findForRestaurant(ON))?.restaurantId).toBe(ON)
  })

  it('/b submit, staff create, PAP create / verify / OpenAPI / poppy.json and the AI agent all use that reader', () => {
    const gate = depositChannelPorts.accounts
    expect(submitBookingDeps().deposit?.accounts).toBe(gate)
    expect(staffBookingDeps().deposit?.accounts).toBe(gate)
    expect(createAgentBookingDeps().accounts).toBe(gate)
    expect(verifyAgentBookingDeps().deposit?.accounts).toBe(gate)
    expect(agentOpenApiDeps().accounts).toBe(gate)
    expect(agentBookingSettingsDeps().accounts).toBe(gate)
    const worker = agentWorkerDeps(async () => false)
    expect(worker.booking.deposit?.accounts).toBe(gate)
    expect(worker.booking.depositsEnabledFor?.(OFF)).toBe(false)
    expect(worker.booking.depositsEnabledFor?.(ON)).toBe(true)
  })

  it('R78: money in flight never reads the gated reader (webhook account store, staff decisions, BOOK-018 hand refunds)', () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_51FAKEkeyForWiringTests0000')
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_wiring_test_secret_000000')
    vi.stubEnv('STRIPE_MODE', 'test')
    expect(paymentWebhookDeps('stripe').accounts).not.toBe(depositChannelPorts.accounts)
    expect(depositDecisionDeps()).not.toHaveProperty('accounts')
    expect(handRefundDeps()).not.toHaveProperty('accounts')
    vi.unstubAllEnvs()
  })
})

describe('depositSurfaceOpen / paymentsSurfaceOpen (/p and the provider webhook, R78)', () => {
  it('on somewhere -> open, the in-flight query is not run', async () => {
    expect(await paymentsSurfaceOpen()).toBe(true)
    expect(state.hasNonFinal).not.toHaveBeenCalled()
  })

  it('off everywhere -> open only while a deposit is not final', async () => {
    state.on = new Set()
    expect(await paymentsSurfaceOpen()).toBe(false)
    state.hasNonFinal.mockResolvedValue(true)
    expect(await paymentsSurfaceOpen()).toBe(true)
  })

  it('a failed in-flight read keeps them open and logs the event (never the switch value)', async () => {
    const { log, lines } = memoryLog()
    const open = await depositSurfaceOpen({ enabledAnywhere: () => false, activity: { hasNonFinal: async () => { throw new Error('db down') } }, log })
    expect(open).toBe(true)
    expect(lines.map((l) => l.event)).toEqual(['deposits.activity_read_failed'])
  })
})

describe('NON_FINAL_DEPOSIT_STATUSES: every status a move can still leave', () => {
  it('kept and refunded_elsewhere are final; every other status is in flight', () => {
    const all = Object.keys(DEPOSIT_TRANSITIONS) as DepositStatus[]
    expect([...NON_FINAL_DEPOSIT_STATUSES].sort()).toEqual(['awaiting', 'lapsed', 'paid', 'refund_failed', 'refund_pending', 'refunded'])
    expect(all.filter((s) => !NON_FINAL_DEPOSIT_STATUSES.includes(s)).sort()).toEqual(['kept', 'refunded_elsewhere'])
  })
})

describe('withoutDepositTemplate', () => {
  it('drops only the deposit request and leaves the input as it was', () => {
    const byKind = { received: 1, deposit_request: 2 }
    expect(withoutDepositTemplate(byKind)).toEqual({ received: 1 })
    expect(byKind).toEqual({ received: 1, deposit_request: 2 })
  })
})
