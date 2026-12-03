/**
 * BOOK-022 AC-2 (spec: "never shown to the guest on any channel"): the
 * staff-only Table never reaches a guest-facing answer. Each surface is driven
 * with a booking that carries a table, and its output must not contain it:
 * the WhatsApp message builders, the AI assistant's tools and prompt, the
 * personal-agent (PAP) status view, poppy.json and the OpenAPI document; the
 * /b booking page carries no booking row at all.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { createAgentToolExecutor } from '@/application/agent/agent-tools'
import { decideBookingRequest } from '@/application/booking/decide-booking-request'
import { bookingMessageFor } from '@/application/booking/booking-message-for'
import { buildBookingText, buildBookingTemplateParams } from '@/domain/services/booking-message'
import { agentBookingStatusView } from '@/domain/services/agent-booking'
import { buildAgentBookingOpenApi, buildCollectionStatement, buildPoppyJson } from '@/domain/services/poppy-documents'
import { bookingSkill } from '@/application/agent/skills/booking-skill'
import { AGENT_TOOL_NAMES, DEFAULT_DISCLOSURE_TEXT } from '@/domain/value-objects/agent-config'
import { EMPTY_BOOKING_HOURS } from '@/domain/value-objects/booking-hours'
import type { AgentBooking, BookingRequest, BookingWithPhone } from '@/domain/entities/booking-request'
import type { BookingTemplateKind } from '@/domain/value-objects/booking-config'
import { FakeAgentStore, FakeClock, fakeBookingWorld, fakeToolData } from './agent-fakes'

const TABLE = 'TBL-SECRET-9'
const R = 'rest-a'
const PHONE = '+85291234567'
const KEY = { restaurantId: R, phone: PHONE }
const KINDS: BookingTemplateKind[] = ['received', 'confirmed', 'declined', 'reminder', 'changed', 'cancelled']

const leaks = (value: unknown) => {
  const text = JSON.stringify(value)
  return text.includes(TABLE) || /table_label|tableLabel/.test(text)
}

const booking = (over: Partial<BookingRequest> = {}): BookingWithPhone => ({
  id: 'b0000000-0000-4000-8000-000000000001', restaurantId: R, memberId: null, phone: PHONE, name: '陳生', partySize: 4,
  bookingDate: '2026-11-25', bookingTime: '19:30', notes: null, status: 'confirmed', declineReason: null, decidedBy: null,
  decidedAt: null, source: 'chat', campaignId: null, createdAt: '2026-11-19T00:00:00Z', decisionMessageStatus: null,
  tableLabel: TABLE, ...over,
}) as BookingWithPhone

/** Every key named `table` or `table_label` among the OpenAPI schemas' properties. */
function tableProperties(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => tableProperties(n, out))
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'properties' && v && typeof v === 'object') out.push(...Object.keys(v).filter((p) => /^table(_label)?$|^tableLabel$/.test(p)))
      tableProperties(v, out)
    }
  }
  return out
}

describe('AC-2: WhatsApp message builders never carry the table', () => {
  it('bookingMessageFor + the text and template params of every kind', async () => {
    const input = await bookingMessageFor({ settings: { getRestaurant: async () => ({ name: 'OMC', logoUrl: null, whatsappNumber: null }) } }, booking(), 'confirmed')
    expect(leaks(input)).toBe(false)
    for (const kind of KINDS) {
      for (const language of ['zh_hk', 'en'] as const) expect(leaks(buildBookingText(kind, language, input.details))).toBe(false)
    }
    expect(leaks(buildBookingTemplateParams(input.details))).toBe(false)
  })

  it('a staff decision on a booking with a table sends a message without it', async () => {
    const clock = new FakeClock()
    const world = fakeBookingWorld(clock)
    world.settings.setConfig(R, { mode: 'simple', maxPartySize: 8 })
    world.settings.restaurants.set(R, { name: 'OMC', logoUrl: null, whatsappNumber: null })
    const row = await world.requests.insert({
      restaurantId: R, memberId: null, phone: PHONE, name: '陳生', partySize: 4, bookingDate: '2026-11-25', bookingTime: '19:30',
      notes: null, source: 'chat', campaignId: null, token: 'tok-1',
    })
    Object.assign(row, { tableLabel: TABLE })
    await decideBookingRequest(
      { requests: world.requests, settings: world.settings, sender: world.sender, now: clock.now },
      { restaurantId: R, userId: 'staff-1', bookingId: row.id, decision: 'confirmed' }
    )
    expect(world.sender.sent).toHaveLength(1)
    expect(leaks(world.sender.sent)).toBe(false)
  })
})

describe('AC-2: the AI assistant never sees the table', () => {
  it('list_my_bookings and propose_booking_cancel answer without it; the booking prompt never names it', async () => {
    const clock = new FakeClock()
    const store = new FakeAgentStore(clock)
    const world = fakeBookingWorld(clock)
    world.settings.setConfig(R, { mode: 'simple', maxPartySize: 8 })
    world.settings.restaurants.set(R, { name: 'OMC', logoUrl: null, whatsappNumber: null })
    const row = await world.requests.insert({
      restaurantId: R, memberId: 'member-1', phone: PHONE, name: '陳生', partySize: 4, bookingDate: '2026-11-25', bookingTime: '19:30',
      notes: null, source: 'chat', campaignId: null, token: 'tok-2',
    })
    Object.assign(row, { status: 'confirmed', tableLabel: TABLE })
    clock.advance(60_000)
    const msg = store.seed({ restaurant_id: R, phone: PHONE, role: 'user', text: 'msg' })
    const { getConfig, ...ports } = world.deps
    const exec = createAgentToolExecutor({
      key: KEY, enabledTools: [...AGENT_TOOL_NAMES], handoffSilenceHours: 12, now: clock.now, data: fakeToolData(), silences: store,
      agentMode: 'auto',
      booking: { ...ports, config: await getConfig(R), inboundCreatedAt: () => store.userMessageCreatedAt(KEY, msg.id), proposalOwner: `run-${msg.id}`, disclosureText: DEFAULT_DISCLOSURE_TEXT },
    })
    const list = await exec('list_my_bookings', {})
    expect(JSON.stringify(list)).toContain('19:30')
    expect(leaks(list)).toBe(false)
    expect(leaks(await exec('propose_booking_cancel', { bookingRef: row.id.slice(0, 8) }))).toBe(false)
    const skillSource = fs.readFileSync(path.join(process.cwd(), 'src/application/agent/skills/booking-skill.ts'), 'utf8')
    expect(/table_label|tableLabel/.test(skillSource)).toBe(false)
    expect(bookingSkill.id).toBe('booking')
  })
})

describe('AC-2: personal agents (PAP), poppy.json and the OpenAPI document', () => {
  it('the PAP status view lists its fixed fields only', () => {
    const agent = {
      ...booking(), confirmCode: null, verifyExpiresAt: null, verifiedAt: null, verifiedWamid: null, statusTokenHash: null, idempotencyKey: null,
    } as AgentBooking
    const view = agentBookingStatusView(agent, new Date('2026-11-20T00:00:00Z'))
    expect(Object.keys(view).sort()).toEqual(['booking_id', 'date', 'party_size', 'status', 'time'])
    expect(leaks(view)).toBe(false)
  })

  it('poppy.json and the OpenAPI document (with hours, a dining time and a deposit-free tenant) describe no table field', () => {
    const poppy = buildPoppyJson({ restaurantName: 'OMC', websiteHost: 'omc.example', openApiUrl: 'https://x.example/openapi.json' })
    expect(leaks(poppy)).toBe(false)
    const doc = buildAgentBookingOpenApi({
      restaurantName: 'OMC', apiBaseUrl: 'https://x.example/api/poppy/p1', maxPartySize: 8, statement: buildCollectionStatement('OMC', 'https://x.example/privacy'),
      booking: { hours: { ...EMPTY_BOOKING_HOURS, scheduleEnabled: true, tableMinutes: 120 }, today: '2026-11-20' }, deposit: null,
    })
    expect(leaks(doc)).toBe(false)
    expect(tableProperties(doc)).toEqual([])
  })
})

describe('AC-2: the /b booking page and the guest-side reads', () => {
  it('the /b view and every guest read select no table column', () => {
    const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8')
    for (const file of [
      'src/application/booking/resolve-booking-link.ts',
      'src/app/b/[token]/page.tsx',
      'src/app/api/b/[token]/route.ts',
      'src/application/booking/get-agent-booking-status.ts',
      'src/application/booking/create-agent-booking.ts',
      'src/domain/services/agent-booking.ts',
      'src/domain/services/poppy-documents.ts',
      'src/application/agent/agent-booking-change-tools.ts',
      'src/application/agent/agent-booking-tools.ts',
    ]) {
      expect(/table_label|tableLabel/.test(read(file)), file).toBe(false)
    }
    // The guest-side column lists (booking page, webhook, agent) never select it; only the staff list does.
    const repo = read('src/infrastructure/supabase/repositories/booking-request-repository.ts')
    const bookingColumns = repo.slice(repo.indexOf('const BOOKING_COLUMNS'), repo.indexOf('export const STAFF_COLUMNS'))
    expect(bookingColumns).not.toContain('table_label')
    expect(repo.slice(repo.indexOf('export const STAFF_COLUMNS'))).toContain('table_label')
  })
})
