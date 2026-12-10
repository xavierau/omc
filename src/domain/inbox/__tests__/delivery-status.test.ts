import { describe, expect, it } from 'vitest'
import { DELIVERY_STATUSES, formatStatusError, isDeliveryStatus, statusAdvances, type DeliveryStatus } from '../delivery-status'

// INBOX-001 AC-R5 (unit): the forward-only rule.
const ORDER: DeliveryStatus[] = ['pending', 'sent', 'delivered', 'read']

describe('statusAdvances (R5)', () => {
  it('any status applies to a message with none', () => {
    for (const s of DELIVERY_STATUSES) expect(statusAdvances(s, null)).toBe(true)
  })

  it('among pending < sent < delivered < read, only a strictly higher status advances', () => {
    for (const [i, current] of ORDER.entries()) {
      for (const [j, next] of ORDER.entries()) expect(statusAdvances(next, current)).toBe(j > i)
    }
  })

  it('read then delivered stays read', () => {
    expect(statusAdvances('delivered', 'read')).toBe(false)
  })

  it('failed applies over every non-failed status, and nothing moves a failed message', () => {
    for (const current of ORDER) expect(statusAdvances('failed', current)).toBe(true)
    for (const next of DELIVERY_STATUSES) expect(statusAdvances(next, 'failed')).toBe(false)
  })
})

describe('formatStatusError', () => {
  it('joins code and title', () => {
    expect(formatStatusError(131047, 'Re-engagement message')).toBe('131047 Re-engagement message')
  })

  it('caps at 200 code points, CJK included', () => {
    expect(Array.from(formatStatusError('1', '錯'.repeat(500)) ?? '')).toHaveLength(200)
  })

  it('is null when neither part is present', () => {
    expect(formatStatusError(null, undefined)).toBeNull()
    expect(formatStatusError('', '  ')).toBeNull()
  })
})

describe('isDeliveryStatus', () => {
  it('accepts the five statuses only', () => {
    expect(DELIVERY_STATUSES.every(isDeliveryStatus)).toBe(true)
    expect(isDeliveryStatus('queued')).toBe(false)
    expect(isDeliveryStatus(3)).toBe(false)
  })
})
