// MEM-005 AC-1: each source row maps to the history items the panel shows,
// and every column a stream reads exists in the migrations SQL (memory
// incident_int001_fakes_hid_schema_mismatch: mocked clients accept any column).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HISTORY_STREAMS, PENDING_CONSENT_SOURCES, type HistoryStream } from '@/infrastructure/supabase/repositories/member-history-streams'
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
  // A JOIN keyword row is opted_in from the moment it is written (join-consent.ts).
  const stopped = {
    id: ID,
    category: 'marketing',
    source: 'whatsapp_join_keyword',
    consent_grade: 'strong',
    status: 'opted_out',
    captured_at: '2026-12-01T00:00:00+00:00',
    granted_at: null,
    revoked_at: '2026-12-05T00:00:00+00:00',
  }
  const revoked = { kind: 'consent_revoked', id: ID, at: '2026-12-05T00:00:00.000000Z', category: 'marketing' }

  it('(c) JOIN-captured opted_in row then STOP: a grant at captured_at and a revoke', () => {
    const items = mapAll('consent_records', stopped)
    expect(items).toEqual([
      { kind: 'consent_granted', id: ID, at: '2026-12-01T00:00:00.000000Z', category: 'marketing', source: 'whatsapp_join_keyword', grade: 'strong' },
      revoked,
    ])
    const page = mergeHistoryPage(items.map((i) => [i]), 50)
    expect(page.items.map((i) => i.kind)).toEqual(['consent_revoked', 'consent_granted'])
  })

  it('(c) a capture-time grant still opted_in gives one grant, whatever its source', () => {
    for (const source of ['whatsapp_join_keyword', 'partner_api', 'pre-system migration', 'notebook 2025']) {
      const items = mapAll('consent_records', { ...stopped, source, status: 'opted_in', revoked_at: null })
      expect(items).toEqual([expect.objectContaining({ kind: 'consent_granted', at: '2026-12-01T00:00:00.000000Z', source })])
    }
  })

  // prompt-marketing-optin.ts inserts these pending; reject-marketing-optin.ts revokes them.
  it.each(['inbound_first_wamid.HBgL123', 'my_card_22222222-2222-4222-8222-222222222222'])(
    '(a) pending prompt row %s then rejected: no grant, one revoke',
    (source) => {
      expect(mapAll('consent_records', { ...stopped, source })).toEqual([revoked])
    }
  )

  it('(b) pending row then STOP: no grant', () => {
    expect(mapAll('consent_records', { ...stopped, source: 'my_card_33333333-3333-4333-8333-333333333333' })).toEqual([revoked])
  })

  it('(b) a partner_api row STOPped before any promotion is not proof of a grant (it may have been pending)', () => {
    expect(mapAll('consent_records', { ...stopped, source: 'partner_api' })).toEqual([revoked])
  })

  it('(d) pending promoted to opted_in by YES: one grant at granted_at, not two', () => {
    const promoted = { ...stopped, source: 'inbound_first_wamid.HBgL123', status: 'opted_in', granted_at: '2026-12-02T00:00:00+00:00', revoked_at: null }
    expect(mapAll('consent_records', promoted)).toEqual([expect.objectContaining({ kind: 'consent_granted', at: '2026-12-02T00:00:00.000000Z' })])
    const thenStopped = mapAll('consent_records', { ...promoted, status: 'opted_out', revoked_at: '2026-12-05T00:00:00+00:00' })
    expect(thenStopped.map((i) => [i.kind, i.at])).toEqual([
      ['consent_granted', '2026-12-02T00:00:00.000000Z'],
      ['consent_revoked', '2026-12-05T00:00:00.000000Z'],
    ])
  })

  it('(e) the revoke item carries no source: the stop channel is not stored', () => {
    const item = mapAll('consent_records', stopped).find((i) => i.kind === 'consent_revoked')
    expect(item).not.toHaveProperty('source')
  })

  it('gives no item for a row still pending', () => {
    expect(mapAll('consent_records', { ...stopped, source: 'inbound_first_wamid.X', status: 'pending', revoked_at: null })).toEqual([])
  })

  it('treats _ in a pending-source prefix literally, as the SQL filter does', () => {
    const items = mapAll('consent_records', { ...stopped, source: 'inboundXfirstYwamid' })
    expect(items.map((i) => i.kind)).toEqual(['consent_granted', 'consent_revoked'])
  })

  // The pending-source deny-list is only right while it names every source a pending row can carry.
  it('the pending-source deny-list matches the sources the pending writers use', () => {
    const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8')
    expect(read('src/app/api/webhooks/whatsapp/optin-prompt.ts')).toContain('source: `inbound_first_${')
    expect(read('src/app/api/webhooks/whatsapp/my-card-handler.ts')).toContain('source: `my_card_${')
    expect(read('src/infrastructure/supabase/repositories/consent-record-repository.ts')).toContain("const PARTNER_API_SOURCE = 'partner_api'")
    const markPendingCallers = ['src/application/prompt-marketing-optin.ts', 'src/infrastructure/supabase/repositories/consent-record-repository.ts']
    expect(markPendingCallers.every((f) => read(f).includes('ConsentRecord.markPending('))).toBe(true)
    expect(PENDING_CONSENT_SOURCES).toEqual({ prefixes: ['inbound_first_', 'my_card_'], exact: ['partner_api'] })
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
