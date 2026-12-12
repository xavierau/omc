import { describe, it, expect } from 'vitest'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { describeHistoryItem, eventLabelKey, type HistoryMsg } from '@/components/dashboard/member-history-labels'
import { formatHistoryTime } from '@/components/dashboard/member-history-time'
import type { EventType } from '@/domain/entities/event'

const F = { bookingDate: (d: string) => `D(${d})`, time: (iso: string) => `T(${iso})` }
const ID = '11111111-1111-4111-8111-111111111111'

function has(messages: Record<string, unknown>, key: string): boolean {
  return key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages.memberHistory) !== undefined
}

const ALL_EVENT_TYPES: EventType[] = [
  'join', 'redeem', 'receipt', 'campaign', 'points', 'unsubscribe', 'reward_redeem', 'pos_transaction', 'pos_refund',
  'pos_customer_link', 'integration_error', 'whatsapp_error', 'consent_imported', 'consent_granted', 'consent_revoked',
  'consent_expired', 'stamp', 'stamp_reversal', 'reachability_restored', 'booking.member_relinked', 'booking.staff_created',
  'booking.staff_edited', 'booking.staff_cancelled', 'booking.checked_in', 'booking.check_in_undone',
]

function keysOf(msg: HistoryMsg): string[] {
  return [msg.key, ...Object.values(msg.values ?? {}).flatMap((v) => (typeof v === 'object' ? keysOf(v) : []))]
}

describe('describeHistoryItem', () => {
  it('labels every member-facing event type in both locales; dots become underscores', () => {
    expect(eventLabelKey('booking.checked_in')).toBe('event.booking_checked_in')
    for (const type of ALL_EVENT_TYPES) {
      expect(has(en, eventLabelKey(type)), `en ${type}`).toBe(true)
      expect(has(zh, eventLabelKey(type)), `zh ${type}`).toBe(true)
    }
  })

  it('falls back to the generic line with the raw type for a type with no label', () => {
    const line = describeHistoryItem({ kind: 'event', id: ID, at: 'x', eventType: 'tier_changed', detail: {} }, F)
    expect(has(en, line.title.key)).toBe(false)
    expect(line.fallback).toEqual({ key: 'event.unknown', values: { type: 'tier_changed' } })
  })

  it('signs points and shows money for receipts', () => {
    const pts = describeHistoryItem({ kind: 'event', id: ID, at: 'x', eventType: 'points', detail: { amount: -10 } }, F)
    expect(pts.details).toEqual([{ key: 'detail.points', values: { amount: '-10' } }])
    const receipt = describeHistoryItem({ kind: 'event', id: ID, at: 'x', eventType: 'receipt', detail: { amount: 120 } }, F)
    expect(receipt.details).toEqual([{ key: 'detail.money', values: { amount: 120 } }])
  })

  it('describes a read campaign message with its status time and no body', () => {
    const line = describeHistoryItem(
      { kind: 'message', id: ID, at: 'q', direction: 'outbound', category: 'marketing', templateName: 'xmas', campaignName: 'Xmas', status: 'read', statusAt: 'r', errorCode: null },
      F
    )
    expect(line.title.key).toBe('kind.messageOutbound')
    expect(line.details.map((d) => d.key)).toEqual(['detail.campaign', 'detail.template', 'detail.statusAt'])
    expect(line.details[2].values).toEqual({ status: { key: 'messageStatus.read', raw: 'read' }, time: 'T(r)' })
  })

  it('(e) a stop shows no source detail: the stop channel is not stored', () => {
    const line = describeHistoryItem({ kind: 'consent_revoked', id: ID, at: 'x', category: 'marketing' }, F)
    expect(line.title.key).toBe('kind.consentRevoked')
    expect(line.details).toEqual([])
  })

  it('every key it produces for each kind exists in both locales', () => {
    const items = [
      { kind: 'message', id: ID, at: 'q', direction: 'inbound', category: 'service', templateName: null, campaignName: null, status: 'failed', statusAt: 'f', errorCode: '131049' },
      { kind: 'consent_granted', id: ID, at: 'x', category: 'marketing', source: 'whatsapp_join', grade: 'strong' },
      { kind: 'consent_revoked', id: ID, at: 'x', category: 'marketing' },
      { kind: 'booking_created', id: ID, at: 'x', bookingDate: '2026-12-20', bookingTime: '19:30', partySize: 2 },
      { kind: 'booking_decided', id: ID, at: 'x', bookingDate: '2026-12-20', bookingTime: '19:30', partySize: 2, outcome: 'declined' },
      { kind: 'booking_cancelled', id: ID, at: 'x', bookingDate: '2026-12-20', bookingTime: '19:30', partySize: 2 },
      { kind: 'booking_no_show', id: ID, at: 'x', bookingDate: '2026-12-20', bookingTime: '19:30', partySize: 2 },
      { kind: 'booking_checked_in', id: ID, at: 'x', bookingDate: '2026-12-20', bookingTime: '19:30', partySize: 2 },
      { kind: 'coupon_issued', id: ID, at: 'x', couponType: 'welcome', title: 'Welcome 10%', campaignName: 'Welcome' },
      { kind: 'coupon_issued', id: ID, at: 'x', couponType: 'welcome', title: null, campaignName: null },
      { kind: 'event', id: ID, at: 'x', eventType: 'join', detail: { source: 'whatsapp', couponCode: 'W1' } },
    ] as const
    for (const item of items) {
      const line = describeHistoryItem(item, F)
      const keys = [line.title, ...line.details].flatMap(keysOf)
      for (const k of keys) {
        expect(has(en, k), `en ${item.kind} ${k}`).toBe(true)
        expect(has(zh, k), `zh ${item.kind} ${k}`).toBe(true)
      }
    }
  })
})

describe('formatHistoryTime', () => {
  it('shows Hong Kong time whatever the zone of the instant', () => {
    expect(formatHistoryTime('2026-12-12T16:30:00.000000Z', 'en')).toContain('Dec 13, 2026')
    expect(formatHistoryTime('2026-12-12T16:30:00.000000Z', 'en')).toContain('00:30')
  })
})
