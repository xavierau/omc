// BOOK-016 (spec AC-1, AC-3, UI Feedback States): Settings → Booking →
// Payments offers Create and Link while no account is active; Stripe's return
// marker becomes the linked notice or an inline error.
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string) => `${ns}.${key}`,
}))

import { PaymentsBlock } from '../booking-settings/payments-block'
import { paymentChip, paymentsLanding, type LinkNotice, type PaymentAccountHook } from '@/hooks/use-payment-account'
import type { PaymentAccountView } from '@/application/payments/payment-account'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const view = (status: PaymentAccountView['status'], patch: Partial<PaymentAccountView> = {}): PaymentAccountView => ({
  provider: 'stripe', status, chargesEnabled: status === 'active', currency: status === 'active' ? 'HKD' : null, restrictionReason: null, ...patch,
})

function hook(account: PaymentAccountView | null, patch: Partial<PaymentAccountHook> = {}): PaymentAccountHook {
  return {
    loading: false, loadFailed: false, account, canManage: true, chip: paymentChip(account), connecting: false, connectError: null, connect: async () => {},
    linking: false, linkNotice: null, link: async () => {}, ...patch,
  }
}

const render = (h: PaymentAccountHook) => renderToStaticMarkup(<PaymentsBlock payments={h} />)

describe('AC-1: Create and Link while no account is active', () => {
  it.each([
    ['none', null, 'connect'],
    ['pending', view('pending'), 'continue'],
    ['restricted', view('restricted', { restrictionReason: 'requirements.past_due' }), 'continue'],
    ['disconnected', view('disabled', { restrictionReason: 'deauthorized' }), 'connect'],
  ] as const)('%s: both actions for an admin', (_label, account, createKey) => {
    const html = render(hook(account))
    expect(html).toMatch(new RegExp(`data-testid="booking-settings-payment-connect"[^>]*>bookingSettings\\.payments\\.${createKey}<`))
    expect(html).toMatch(/data-testid="booking-settings-payment-link"[^>]*>bookingSettings\.payments\.link</)
  })

  it('active: neither action (Link hidden as Connect is)', () => {
    const html = render(hook(view('active')))
    expect(html).not.toContain('booking-settings-payment-link"')
    expect(html).not.toContain('booking-settings-payment-connect')
  })

  it('non-admin: no Link', () => {
    expect(render(hook(null, { canManage: false }))).not.toContain('booking-settings-payment-link"')
  })

  it('while opening Stripe both buttons are disabled and Link says Opening', () => {
    const html = render(hook(null, { linking: true }))
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="booking-settings-payment-link"[^>]*>bookingSettings\.payments\.opening</)
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="booking-settings-payment-connect"/)
  })
})

describe('UI Feedback States: the notice', () => {
  it('linked → status line "Stripe account linked"', () => {
    const html = render(hook(view('active'), { linkNotice: 'linked' }))
    expect(html).toMatch(/role="status" data-testid="booking-settings-payment-linked"[^>]*>bookingSettings\.payments\.linked</)
  })

  it.each(['unavailable', 'failed', 'expired', 'currency', 'taken'] as const)('%s → inline alert, actions still offered', (notice: LinkNotice) => {
    const html = render(hook(null, { linkNotice: notice }))
    expect(html).toMatch(new RegExp(`role="alert" data-testid="booking-settings-payment-link-error" data-kind="${notice}"[^>]*>bookingSettings\\.payments\\.linkError\\.${notice}<`))
    expect(html).toContain('booking-settings-payment-link"')
  })
})

describe('the ?payments= landing markers', () => {
  it('maps every outcome the return route sends', () => {
    expect(paymentsLanding('linked')).toEqual({ refresh: true, notice: 'linked' })
    expect(paymentsLanding('link_active')).toEqual({ refresh: true, notice: null })
    expect(paymentsLanding('link_cancelled')).toEqual({ refresh: false, notice: 'failed' })
    expect(paymentsLanding('link_failed')).toEqual({ refresh: false, notice: 'failed' })
    expect(paymentsLanding('link_expired')).toEqual({ refresh: false, notice: 'expired' })
    expect(paymentsLanding('link_currency')).toEqual({ refresh: false, notice: 'currency' })
    expect(paymentsLanding('link_taken')).toEqual({ refresh: false, notice: 'taken' })
    expect(paymentsLanding('return')).toEqual({ refresh: true, notice: null })
    expect(paymentsLanding('refresh')).toEqual({ refresh: true, notice: null })
  })

  it('anything else is ignored', () => {
    for (const m of [null, '', 'toString', '__proto__', 'acct_1X', 'linked ']) expect(paymentsLanding(m)).toBeNull()
  })
})

describe('copy: en and zh-HK per the spec', () => {
  it('has every key, with the spec wording', () => {
    const e = en.bookingSettings.payments
    const z = zh.bookingSettings.payments
    expect(e.connect).toBe('Create a Stripe account')
    expect(e.link).toBe('Link my existing Stripe account')
    expect(e.linked).toBe('Stripe account linked')
    expect(e.linkError).toMatchObject({
      unavailable: 'Stripe is unavailable right now, try again later.',
      failed: 'Not linked, try again.',
      expired: 'This link has expired, start again.',
      currency: "This Stripe account doesn't use HKD.",
    })
    expect(Object.keys(z.linkError).sort()).toEqual(Object.keys(e.linkError).sort())
    for (const v of [z.connect, z.link, z.linked, ...Object.values(z.linkError)]) expect(v).toMatch(/[一-鿿]/)
  })
})
