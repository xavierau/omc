// BOOK-010 (spec AC-4, AC-7, AC-8, AC-15): our AI reply agent's booking tools
// refuse a slot that cannot take the party with `full` + suggestedTimes that
// fit, the create/confirm steps write through the atomic check-and-insert,
// and BOOKING RULES says only that times may be full.
// FakeClock: 2026-11-19T10:00Z = Thu 18:00 in Hong Kong; each job() is +1 min. 2026-11-21 is a Saturday.
import { describe, it, expect } from 'vitest'
import { createAgentToolExecutor } from '@/application/agent/agent-tools'
import { bookingSkill } from '@/application/agent/skills/booking-skill'
import { AGENT_TOOL_NAMES, DEFAULT_DISCLOSURE_TEXT } from '@/domain/value-objects/agent-config'
import { FULL_TIMES_RULE } from '@/domain/services/agent-booking'
import { EMPTY_BOOKING_HOURS, type BookingHours } from '@/domain/value-objects/booking-hours'
import type { BookingConfig } from '@/domain/value-objects/booking-config'
import { FakeAgentStore, FakeClock, fakeBookingWorld, fakeToolData } from '@/application/__tests__/agent-fakes'

const R = 'rest-a'
const PHONE = '+85291234567'
const KEY = { restaurantId: R, phone: PHONE }
const DAY = '2026-11-21'
const lunchDinner = [
  { label: '午市', first: '12:00', last: '14:00' },
  { label: '晚市', first: '18:00', last: '21:30' },
]
const HOURS: BookingHours = {
  ...EMPTY_BOOKING_HOURS,
  weekly: { mon: lunchDinner, tue: lunchDinner, wed: lunchDinner, thu: lunchDinner, fri: lunchDinner, sat: lunchDinner, sun: lunchDinner },
  intervalMinutes: 30,
  noticeHours: 2,
  aheadDays: 30,
  limits: { perSlot: 30, perMeal: null },
}
const GOOD = { date: DAY, time: '19:00', partySize: 4, name: '陳生' }
const SUGGESTED = [
  { date: DAY, time: '19:30' },
  { date: DAY, time: '18:00' },
  { date: DAY, time: '20:00' },
]

function setup(patch: Partial<BookingConfig> = {}) {
  const clock = new FakeClock()
  const store = new FakeAgentStore(clock)
  const world = fakeBookingWorld(clock)
  world.settings.setConfig(R, { mode: 'simple', maxPartySize: 8, bookingHours: HOURS, ...patch })
  world.settings.restaurants.set(R, { name: 'OMC', logoUrl: null, whatsappNumber: null })

  async function job() {
    world.proposals.deliverAll()
    clock.advance(60_000)
    const row = store.seed({ restaurant_id: R, phone: PHONE, role: 'user', text: 'msg' })
    const { getConfig, ...ports } = world.deps
    return createAgentToolExecutor({
      key: KEY, enabledTools: [...AGENT_TOOL_NAMES], handoffSilenceHours: 12, now: clock.now, data: fakeToolData(),
      silences: store, agentMode: 'auto',
      booking: {
        ...ports, room: world.room, config: await getConfig(R), inboundCreatedAt: () => store.userMessageCreatedAt(KEY, row.id),
        proposalOwner: `run-${row.id}`, disclosureText: DEFAULT_DISCLOSURE_TEXT,
      },
    })
  }

  /** Guests already booked by someone else (confirmed). */
  async function guests(time: string, partySize: number, date = DAY) {
    const row = await world.requests.insert({
      restaurantId: R, memberId: null, phone: '+85290000000', name: 'Other', partySize, bookingDate: date, bookingTime: time,
      notes: null, source: 'chat', campaignId: null, token: `tok-${Math.random()}`,
    })
    row.status = 'confirmed'
    return row
  }

  const agentRows = () => world.requests.rows.filter((r) => r.source === 'agent')
  return { world, job, guests, agentRows }
}

describe('AC-4 propose_booking refuses a full slot', () => {
  it('AC-4: 28 of 30, party of 4 → error invalid, fields.time full, suggestedTimes that fit; no proposal', async () => {
    const { world, job, guests } = setup()
    await guests('19:00', 28)
    await guests('18:30', 28)
    const out = await (await job())('propose_booking', GOOD)
    expect(out).toMatchObject({ error: 'invalid', fields: { time: 'full' }, suggestedTimes: SUGGESTED })
    expect(String(out.note)).toMatch(/full/i)
    expect(world.proposals.entries.size).toBe(0)
  })

  it('AC-8: a stopped period → full', async () => {
    const { world, job } = setup()
    world.room.seedStop(R, { date: DAY, scope: 'period', periodLabel: '晚市' })
    expect(await (await job())('propose_booking', GOOD)).toMatchObject({ error: 'invalid', fields: { time: 'full' } })
  })
})

describe('AC-7 create_booking_request after the slot filled', () => {
  it('AC-7: proposed with room, filled before the diner agreed → full + suggestions, nothing created', async () => {
    const { job, guests, agentRows } = setup()
    await guests('19:00', 24)
    expect(await (await job())('propose_booking', GOOD)).toMatchObject({ proposed: true })
    await guests('19:00', 4)
    const out = await (await job())('create_booking_request', {})
    expect(out).toMatchObject({ error: 'invalid', fields: { time: 'full' } })
    expect(out.suggestedTimes).toEqual(expect.arrayContaining([{ date: DAY, time: '19:30' }]))
    expect(agentRows()).toHaveLength(0)
  })

  it('room left → created through the atomic insert', async () => {
    const { world, job, guests, agentRows } = setup()
    await guests('19:00', 20)
    await (await job())('propose_booking', GOOD)
    expect(await (await job())('create_booking_request', {})).toMatchObject({ booked: true })
    expect(agentRows()).toHaveLength(1)
    expect(world.room.calls.some((c) => c.startsWith('insertIfRoom'))).toBe(true)
  })

  it('AC-3: no limits → booked even when the slot holds many guests', async () => {
    const { job, guests, agentRows } = setup({ bookingHours: { ...HOURS, limits: undefined } })
    await guests('19:00', 400)
    await (await job())('propose_booking', GOOD)
    expect(await (await job())('create_booking_request', {})).toMatchObject({ booked: true })
    expect(agentRows()).toHaveLength(1)
  })
})

describe('AC-4 change requests count at the new time', () => {
  async function withBooking() {
    const t = setup()
    const mine = await t.world.requests.insert({
      restaurantId: R, memberId: null, phone: PHONE, name: '陳生', partySize: 2, bookingDate: DAY, bookingTime: '12:00',
      notes: null, source: 'chat', campaignId: null, token: 'tok-mine',
    })
    mine.status = 'confirmed'
    const ref = ((await (await t.job())('list_my_bookings', {})).bookings as Array<{ ref: string }>)[0].ref
    return { ...t, ref }
  }

  it('propose_booking_change to a full time → full + suggestions, nothing stored', async () => {
    const { world, job, guests, ref } = await withBooking()
    await guests('19:00', 30)
    const out = await (await job())('propose_booking_change', { bookingRef: ref, time: '19:00' })
    expect(out).toMatchObject({ error: 'invalid', fields: { time: 'full' } })
    expect(world.proposals.entries.size).toBe(0)
  })

  it('confirm_booking_change after the new time filled → full, no change request', async () => {
    const { world, job, guests, ref } = await withBooking()
    await guests('19:00', 26)
    expect(await (await job())('propose_booking_change', { bookingRef: ref, time: '19:00' })).toMatchObject({ proposed: true })
    await guests('19:00', 3)
    expect(await (await job())('confirm_booking_change', {})).toMatchObject({ error: 'invalid', fields: { time: 'full' } })
    expect(world.requests.rows.filter((r) => r.replacesBookingId)).toHaveLength(0)
  })
})

describe('BOOK-019: a change request does not count against its own original (dining time set)', () => {
  const SEATED: BookingHours = { ...HOURS, tableMinutes: 90, limits: { perSlot: 8, perMeal: null } }

  it('moving a 19:00 table of 4 to 19:30 beside 19:30 × 4 fits (its own 4 are not still seated); a new 4 at 19:30 is full', async () => {
    const t = setup({ bookingHours: SEATED })
    const mine = await t.world.requests.insert({
      restaurantId: R, memberId: null, phone: PHONE, name: '陳生', partySize: 4, bookingDate: DAY, bookingTime: '19:00',
      notes: null, source: 'chat', campaignId: null, token: 'tok-mine',
    })
    mine.status = 'confirmed'
    await t.guests('19:30', 4)
    const ref = ((await (await t.job())('list_my_bookings', {})).bookings as Array<{ ref: string }>)[0].ref
    expect(await (await t.job())('propose_booking', { ...GOOD, time: '19:30' })).toMatchObject({ error: 'invalid', fields: { time: 'full' } })
    expect(await (await t.job())('propose_booking_change', { bookingRef: ref, time: '19:30' })).toMatchObject({ proposed: true })
    expect(await (await t.job())('confirm_booking_change', {})).toMatchObject({ changeRequested: true })
    expect(t.world.requests.rows.filter((r) => r.replacesBookingId === mine.id)).toHaveLength(1)
  })
})

describe('BOOK-019 review finding 1: confirmed 18:00 × 10 moved to 18:30 × 12, limit 20, dining time 120', () => {
  it('fits: the original is not counted against its own move (a new 12 at 18:30 is full)', async () => {
    const t = setup({ maxPartySize: 20, bookingHours: { ...HOURS, tableMinutes: 120, limits: { perSlot: 20, perMeal: null } } })
    const mine = await t.world.requests.insert({
      restaurantId: R, memberId: null, phone: PHONE, name: '陳生', partySize: 10, bookingDate: DAY, bookingTime: '18:00',
      notes: null, source: 'chat', campaignId: null, token: 'tok-mine',
    })
    mine.status = 'confirmed'
    const ref = ((await (await t.job())('list_my_bookings', {})).bookings as Array<{ ref: string }>)[0].ref
    expect(await (await t.job())('propose_booking', { ...GOOD, time: '18:30', partySize: 12 })).toMatchObject({ error: 'invalid', fields: { time: 'full' } })
    expect(await (await t.job())('propose_booking_change', { bookingRef: ref, time: '18:30', partySize: 12 })).toMatchObject({ proposed: true })
    expect(await (await t.job())('confirm_booking_change', {})).toMatchObject({ changeRequested: true })
    expect(t.world.requests.rows.filter((r) => r.replacesBookingId === mine.id)).toMatchObject([{ bookingTime: '18:30', partySize: 12, status: 'pending' }])
  })
})

describe('AC-15 BOOKING RULES', () => {
  const ctx = (hours: BookingHours | null) => ({
    offeredTools: [...AGENT_TOOL_NAMES],
    bookingRules: '',
    bookingHours: hours ? { hours, maxPartySize: 8, today: '2026-11-19' } : null,
  })

  it('AC-15: hours set → "some times may be full; always propose to check", never the numbers', () => {
    const text = bookingSkill.dataSection?.(ctx(HOURS)) ?? ''
    expect(text).toContain(FULL_TIMES_RULE.en)
    expect(text).not.toMatch(/30 位|30 guests/)
    expect(text.endsWith('Other booking notes:\n(none provided)')).toBe(true)
  })

  it('hours not set → no full line (the AGENT-005 text)', () => {
    expect(bookingSkill.dataSection?.(ctx(null)) ?? '').not.toContain(FULL_TIMES_RULE.en)
  })
})

// BOOK-010 F1 (review P2-1): a slot the booking HOURS refuse gets suggestedTimes
// that also fit the party, on propose, create and confirm-change.
describe('F1 P2-1 rules-refusal suggestions skip full times', () => {
  const NEXT = '2026-11-22'
  const closed = (date: string) => ({ ...HOURS, special: [{ date, periods: [] }] })
  const notFull = (out: Record<string, unknown>) => {
    expect(out).toMatchObject({ error: 'invalid' })
    expect(out.suggestedTimes).toEqual(expect.arrayContaining([{ date: NEXT, time: '19:30' }]))
    expect(out.suggestedTimes).not.toContainEqual({ date: NEXT, time: '19:00' })
  }

  it('propose_booking on a closed day', async () => {
    const { world, job, guests } = setup({ bookingHours: closed(DAY) })
    await guests('19:00', 30, NEXT)
    const out = await (await job())('propose_booking', GOOD)
    expect(out.fields).toEqual({ date: 'closed_day' })
    notFull(out)
    expect(world.proposals.entries.size).toBe(0)
  })

  it('create_booking_request after the day closed', async () => {
    const { world, job, guests, agentRows } = setup()
    expect(await (await job())('propose_booking', GOOD)).toMatchObject({ proposed: true })
    world.settings.setConfig(R, { mode: 'simple', maxPartySize: 8, bookingHours: closed(DAY) })
    await guests('19:00', 30, NEXT)
    notFull(await (await job())('create_booking_request', {}))
    expect(agentRows()).toHaveLength(0)
  })

  it('confirm_booking_change after the new day closed', async () => {
    const t = setup()
    const mine = await t.world.requests.insert({
      restaurantId: R, memberId: null, phone: PHONE, name: '陳生', partySize: 4, bookingDate: DAY, bookingTime: '12:00',
      notes: null, source: 'chat', campaignId: null, token: 'tok-mine',
    })
    mine.status = 'confirmed'
    const ref = ((await (await t.job())('list_my_bookings', {})).bookings as Array<{ ref: string }>)[0].ref
    expect(await (await t.job())('propose_booking_change', { bookingRef: ref, time: '19:00' })).toMatchObject({ proposed: true })
    t.world.settings.setConfig(R, { mode: 'simple', maxPartySize: 8, bookingHours: closed(DAY) })
    await t.guests('19:00', 30, NEXT)
    notFull(await (await t.job())('confirm_booking_change', {}))
    expect(t.world.requests.rows.filter((r) => r.replacesBookingId)).toHaveLength(0)
  })

  it('schedule off → no room read, suggestions as BOOK-009 (none)', async () => {
    const { world, job } = setup({ bookingHours: { ...closed(DAY), scheduleEnabled: false } })
    expect(await (await job())('propose_booking', GOOD)).toMatchObject({ proposed: true })
    expect(world.room.calls.filter((c) => c.startsWith('readRoom'))).toHaveLength(0)
  })
})

describe('F1 P3-1 one room read per refusal (AI propose)', () => {
  it('propose_booking on a full slot reads the window once', async () => {
    const { world, job, guests } = setup()
    await guests('19:00', 30)
    expect(await (await job())('propose_booking', GOOD)).toMatchObject({ fields: { time: 'full' } })
    expect(world.room.calls.filter((c) => c.startsWith('readRoom'))).toHaveLength(1)
  })
})
