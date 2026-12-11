// WAQ-017: owner thresholds for the opt-out answer.
import { describe, it, expect } from 'vitest'
import { decideOptOut, optOutOutcome } from '@/domain/services/opt-out-decision'
import type { ClassifyResult } from '@/domain/ports/intent-classifier'

const withOptOut = (label: 'opt_out' | 'no', confidence: number): ClassifyResult =>
  ({ ok: true, label: 'other', confidence: 0.9, optOut: { ok: true, label, confidence } })

describe('decideOptOut', () => {
  it.each([
    [0.95, 'unsubscribe'], [0.9, 'unsubscribe'], [0.89, 'ask'], [0.6, 'ask'], [0.59, 'none'],
  ] as const)('opt_out at %s → %s', (confidence, route) => {
    expect(decideOptOut(withOptOut('opt_out', confidence))).toBe(route)
  })

  it('label no at any confidence → none', () => {
    expect(decideOptOut(withOptOut('no', 0.99))).toBe('none')
  })

  it.each<[string, ClassifyResult | undefined]>([
    ['no classification', undefined],
    ['classifier failure', { ok: false, reason: 'timeout' }],
    ['no opt-out answer', { ok: true, label: 'other', confidence: 0.9 }],
    ['unparseable opt-out answer', { ok: true, label: 'other', confidence: 0.9, optOut: { ok: false, reason: 'parse' } }],
  ])('%s → none (fail open)', (_, result) => {
    expect(decideOptOut(result)).toBe('none')
  })

  it('a usable opt-out answer counts even when the intent answer failed to parse', () => {
    expect(decideOptOut({ ok: false, reason: 'parse', optOut: { ok: true, label: 'opt_out', confidence: 0.97 } }))
      .toBe('unsubscribe')
  })

  it('maps routes to row outcomes', () => {
    expect(optOutOutcome('unsubscribe')).toBe('opt_out')
    expect(optOutOutcome('ask')).toBe('opt_out_asked')
    expect(optOutOutcome('none')).toBeNull()
  })
})
