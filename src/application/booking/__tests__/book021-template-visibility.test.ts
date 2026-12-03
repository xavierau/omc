// BOOK-021 (spec AC-2): Settings → Booking's message list for a restaurant the
// DEPOSITS_ENABLED switch leaves off: the deposit request is neither listed
// (statuses, the editor overview) nor submitted to Meta on a Simple save; the
// other six messages are exactly as before. Switched on, it is back.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DEFAULT_BOOKING_CONFIG, EDITABLE_TEMPLATE_KINDS, TEMPLATE_KINDS, type BookingConfig } from '@/domain/value-objects/booking-config'

const depositsSwitch = vi.hoisted(() => ({ on: false }))
const repo = vi.hoisted(() => ({
  config: null as unknown,
  created: [] as string[],
}))

vi.mock('@/infrastructure/config/deposits-switch', () => ({
  depositsEnabledFor: () => depositsSwitch.on,
  depositsEnabledAnywhere: () => depositsSwitch.on,
}))
vi.mock('@/infrastructure/supabase/repositories/booking-config-repository', () => ({
  getBookingConfig: async () => repo.config,
  saveBookingTemplateEdit: vi.fn(),
  saveProvisionedBookingTemplates: vi.fn(async () => {}),
}))
vi.mock('@/infrastructure/supabase/repositories/whatsapp-template-repository', () => ({ findManyByIdsForRestaurant: async () => [] }))
vi.mock('@/application/ensure-waba-id', () => ({ ensureWabaId: async () => 'waba-1' }))
vi.mock('@/application/update-whatsapp-template', () => ({ updateWhatsAppTemplate: vi.fn() }))
vi.mock('@/application/create-whatsapp-template', () => ({
  createWhatsAppTemplate: vi.fn(async (p: { name: string }) => {
    repo.created.push(p.name)
    const { buildWhatsAppTemplate } = await import('@/test-utils/builders')
    return { template: buildWhatsAppTemplate({ id: `t-${repo.created.length}`, name: p.name }) }
  }),
}))

import { bookingTemplateOverviewFor, bookingTemplateStatusesFor, provisionBookingTemplatesFor } from '../booking-template-deps'

const RID = 'rest-1'

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.test')
  depositsSwitch.on = false
  repo.created = []
  repo.config = { ...structuredClone(DEFAULT_BOOKING_CONFIG), mode: 'simple' } satisfies BookingConfig
})

describe('BOOK-021: the deposit request in Settings → Booking', () => {
  it('off: statuses and the editor overview list the six messages of today, without the deposit request', async () => {
    const statuses = await bookingTemplateStatusesFor(RID)
    expect(Object.keys(statuses)).toEqual([...EDITABLE_TEMPLATE_KINDS])
    const overview = await bookingTemplateOverviewFor(RID)
    expect(Object.keys(overview.templates)).toEqual([...EDITABLE_TEMPLATE_KINDS])
    expect(Object.keys(overview.slots)).toEqual([...EDITABLE_TEMPLATE_KINDS])
  })

  it('off: a Simple save submits the six messages and never the deposit request', async () => {
    const statuses = await provisionBookingTemplatesFor(RID)
    expect(repo.created.some((name) => name.startsWith('booking_deposit_request_'))).toBe(false)
    expect(repo.created.length).toBe(EDITABLE_TEMPLATE_KINDS.length * 2)
    expect(Object.keys(statuses)).toEqual([...EDITABLE_TEMPLATE_KINDS])
  })

  it('on: the deposit request is listed and submitted again', async () => {
    depositsSwitch.on = true
    expect(Object.keys(await bookingTemplateStatusesFor(RID))).toEqual([...TEMPLATE_KINDS])
    await provisionBookingTemplatesFor(RID)
    expect(repo.created.filter((name) => name.startsWith('booking_deposit_request_'))).toHaveLength(2)
  })
})
