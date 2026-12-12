// MEM-005 AC-1: each source row maps to the history items the panel shows,
// and every column a stream reads exists in the migrations SQL (memory
// incident_int001_fakes_hid_schema_mismatch: mocked clients accept any column).
import { describe, it, expect } from 'vitest'
import { HISTORY_STREAMS, type HistoryStream } from '@/infrastructure/supabase/repositories/member-history-streams'
import { mergeHistoryPage } from '@/domain/services/member-history-page'
import { columnsForTable } from './schema-contract/parse-schema'

const ID = '11111111-1111-4111-8111-111111111111'

function streamsOf(table: HistoryStream['table']) {
  return HISTORY_STREAMS.filter((s) => s.table === table)
}

function mapAll(table: HistoryStream['table'], row: Record<string, unknown>) {
  return streamsOf(table)
    .filter((s) => s.accepts(row))
    .map((s) => s.map(row))
}

describe('schema contract', () => {
  it.each(HISTORY_STREAMS.map((s) => [`${s.kind} <- ${s.table}.${s.ts}`, s] as const))('%s reads existing columns', (_n, s) => {
    const schema = columnsForTable(s.table)
    const used = [...s.columns, s.ts, 'id', 'restaurant_id', ...(s.scope === 'member_or_phone' ? ['member_id', 'phone_e164'] : ['member_id'])]
    expect(used.filter((c) => !schema.has(c))).toEqual([])
  })

  it('embeds campaign names through an existing campaign_id', () => {
    for (const s of HISTORY_STREAMS.filter((x) => x.embed)) {
      expect(s.embed).toBe('campaigns(name)')
      expect(columnsForTable(s.table).has('campaign_id')).toBe(true)
    }
    expect(columnsForTable('campaigns').has('name')).toBe(true)
  })

  it('covers every source the brief names', () => {
    expect([...new Set(HISTORY_STREAMS.map((s) => s.table))].sort()).toEqual(
      ['booking_requests', 'consent_records', 'coupons', 'events', 'whatsapp_messages']
    )
  })
})

describe('events', () => {
  it('maps every type and passes only the whitelisted detail fields', () => {
    const [item] = mapAll('events', {
      id: ID,
      type: 'points',
      created_at: '2026-12-12T03:04:05.123456+00:00',
      data_json: { amount: 30, reason: 'receipt', receipt_id: 'r-1', phone: '+85291234567' },
    })
    expect(item).toEqual({
      kind: 'event',
      id: ID,
      at: '2026-12-12T03:04:05.123456Z',
      eventType: 'points',
      detail: { amount: 30, reason: 'receipt' },
    })
  })

  it('keeps an unknown future type as its raw type with no detail', () => {
    const [item] = mapAll('events', { id: ID, type: 'tier_changed', created_at: '2026-12-12T03:04:05+00:00', data_json: null })
    expect(item).toMatchObject({ kind: 'event', eventType: 'tier_changed', detail: {} })
  })

  it('carries a coupon code and a join source', () => {
    const [redeem] = mapAll('events', { id: ID, type: 'redeem', created_at: '2026-12-12T03:04:05+00:00', data_json: { coupon_code: 'WEL-1', coupon_type: 'welcome' } })
    const [join] = mapAll('events', { id: ID, type: 'join', created_at: '2026-12-12T03:04:05+00:00', data_json: { source: 'whatsapp', coupon_code: 'WEL-1' } })
    expect(redeem).toMatchObject({ detail: { couponCode: 'WEL-1' } })
    expect(join).toMatchObject({ detail: { source: 'whatsapp', couponCode: 'WEL-1' } })
  })
})

describe('whatsapp_messages', () => {
  const base = {
    id: ID,
    direction: 'outbound',
    category: 'marketing',
    template_name: 'xmas_promo',
    queued_at: '2026-12-12T03:00:00+00:00',
    sent_at: '2026-12-12T03:00:01+00:00',
    delivered_at: '2026-12-12T03:00:02+00:00',
    read_at: null,
    failed_at: null,
    error_code: null,
    content_preview: 'Merry Xmas Ada, 20% off',
    campaigns: { name: 'Xmas' },
  }

  it('collapses delivered-then-read into one item at the furthest status', () => {
    const items = mapAll('whatsapp_messages', { ...base, status: 'read', read_at: '2026-12-12T03:10:00+00:00' })
    expect(items).toEqual([
      {
        kind: 'message',
        id: ID,
        at: '2026-12-12T03:00:00.000000Z',
        direction: 'outbound',
        category: 'marketing',
        templateName: 'xmas_promo',
        campaignName: 'Xmas',
        status: 'read',
        statusAt: '2026-12-12T03:10:00.000000Z',
        errorCode: null,
      },
    ])
  })

  it('shows a failure with its timestamp and error code, never the body', () => {
    const [item] = mapAll('whatsapp_messages', { ...base, status: 'failed', failed_at: '2026-12-12T03:00:03+00:00', error_code: '131049', campaigns: null })
    expect(item).toMatchObject({ status: 'failed', statusAt: '2026-12-12T03:00:03.000000Z', errorCode: '131049', campaignName: null })
    expect(JSON.stringify(item)).not.toContain('Merry')
  })
})

describe('consent_records', () => {
  const stopped = {
    id: ID,
    category: 'marketing',
    source: 'whatsapp_join',
    consent_grade: 'strong',
    status: 'opted_out',
    captured_at: '2026-12-01T00:00:00+00:00',
    granted_at: null,
    revoked_at: '2026-12-05T00:00:00+00:00',
  }

  it('gives a granted and a revoked item for a row that was revoked', () => {
    const items = mapAll('consent_records', stopped)
    expect(items).toEqual([
      { kind: 'consent_granted', id: ID, at: '2026-12-01T00:00:00.000000Z', category: 'marketing', source: 'whatsapp_join', grade: 'strong' },
      { kind: 'consent_revoked', id: ID, at: '2026-12-05T00:00:00.000000Z', category: 'marketing', source: 'whatsapp_join' },
    ])
    const page = mergeHistoryPage(items.map((i) => [i]), 50)
    expect(page.items.map((i) => i.kind)).toEqual(['consent_revoked', 'consent_granted'])
  })

  it('dates a promoted pending row at granted_at, not captured_at', () => {
    const items = mapAll('consent_records', { ...stopped, status: 'opted_in', granted_at: '2026-12-02T00:00:00+00:00', revoked_at: null })
    expect(items).toEqual([expect.objectContaining({ kind: 'consent_granted', at: '2026-12-02T00:00:00.000000Z' })])
  })

  it('gives no granted item for a row still pending', () => {
    expect(mapAll('consent_records', { ...stopped, status: 'pending', revoked_at: null })).toEqual([])
  })
})

describe('booking_requests', () => {
  const booking = {
    id: ID,
    booking_date: '2026-12-20',
    booking_time: '19:30:00',
    party_size: 4,
    created_at: '2026-12-10T01:00:00+00:00',
    decided_at: '2026-12-10T02:00:00+00:00',
    cancelled_at: null,
    no_show_marked_at: null,
    checked_in_at: '2026-12-20T11:31:00+00:00',
  }
  const facts = { bookingDate: '2026-12-20', bookingTime: '19:30', partySize: 4 }

  it('gives created, decided and checked-in items for a confirmed booking the diner arrived for', () => {
    expect(mapAll('booking_requests', { ...booking, status: 'confirmed' })).toEqual([
      { kind: 'booking_created', id: ID, at: '2026-12-10T01:00:00.000000Z', ...facts },
      { kind: 'booking_decided', id: ID, at: '2026-12-10T02:00:00.000000Z', outcome: 'confirmed', ...facts },
      { kind: 'booking_checked_in', id: ID, at: '2026-12-20T11:31:00.000000Z', ...facts },
    ])
  })

  it('reads a no-show as confirmed first, and a declined row as declined', () => {
    const noShow = mapAll('booking_requests', { ...booking, status: 'no_show', checked_in_at: null, no_show_marked_at: '2026-12-20T13:00:00+00:00' })
    expect(noShow.map((i) => i.kind)).toEqual(['booking_created', 'booking_decided', 'booking_no_show'])
    expect(noShow[1]).toMatchObject({ outcome: 'confirmed' })
    const declined = mapAll('booking_requests', { ...booking, status: 'declined', checked_in_at: null })
    expect(declined[1]).toMatchObject({ kind: 'booking_decided', outcome: 'declined' })
  })

  it('gives a cancelled item at cancelled_at', () => {
    const items = mapAll('booking_requests', { ...booking, status: 'cancelled', decided_at: null, checked_in_at: null, cancelled_at: '2026-12-11T00:00:00+00:00' })
    expect(items.map((i) => i.kind)).toEqual(['booking_created', 'booking_cancelled'])
  })
})

describe('coupons', () => {
  it('gives an issued item with type, title and campaign', () => {
    const [item] = mapAll('coupons', { id: ID, type: 'welcome', title: 'Welcome 10% off', created_at: '2026-12-01T00:00:00+00:00', campaigns: { name: 'Welcome' } })
    expect(item).toEqual({ kind: 'coupon_issued', id: ID, at: '2026-12-01T00:00:00.000000Z', couponType: 'welcome', title: 'Welcome 10% off', campaignName: 'Welcome' })
  })
})
