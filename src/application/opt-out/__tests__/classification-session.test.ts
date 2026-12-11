// WAQ-017: one classification and one row per message, shared by the
// opt-out check and the booking router.
import { describe, it, expect } from 'vitest'
import { ClassificationSession } from '../classification-session'
import { FakeClassificationStore, FakeIntentClassifier } from '@/test-utils/fake-intent-classifier'

const optOut = { ok: true as const, label: 'opt_out' as const, confidence: 0.93 }

function session(result = { ok: true as const, label: 'other' as const, confidence: 0.8, optOut }) {
  const classifier = new FakeIntentClassifier(result)
  const store = new FakeClassificationStore()
  return { s: new ClassificationSession(classifier, store), classifier, store }
}

describe('ClassificationSession', () => {
  it('classifies once however often it is asked', async () => {
    const { s, classifier } = session()
    const [a, b] = await Promise.all([s.classify('x'), s.classify('x')])
    await s.classify('x')
    expect(classifier.calls).toHaveLength(1)
    expect(a).toBe(b)
  })

  it('records once; the opt-out answer and an override go on the row', async () => {
    const { s, store } = session()
    await s.classify('x')
    s.overrideOutcome('opt_out')
    const first = await s.record({ restaurantId: 'r', messageId: 'm', label: 'other', confidence: 0.8, outcome: 'fallback' })
    const second = await s.recordIfClassified('r', 'm')
    expect(first).toEqual({ status: 'recorded' })
    expect(second).toBe(first)
    expect(store.rows).toEqual([{
      restaurantId: 'r', messageId: 'm', label: 'other', confidence: 0.8, outcome: 'opt_out',
      optOutLabel: 'opt_out', optOutConfidence: 0.93,
    }])
  })

  it('recordIfClassified writes nothing when the message was never classified', async () => {
    const { s, store } = session()
    expect(await s.recordIfClassified('r', 'm')).toBeNull()
    expect(store.rows).toEqual([])
  })

  it('a classifier failure is recorded as error with null answers', async () => {
    const classifier = new FakeIntentClassifier({ ok: false, reason: 'timeout' })
    const store = new FakeClassificationStore()
    const s = new ClassificationSession(classifier, store)
    await s.classify('x')
    await s.recordIfClassified('r', 'm')
    expect(store.rows).toEqual([{
      restaurantId: 'r', messageId: 'm', label: null, confidence: null, outcome: 'error', optOutLabel: null, optOutConfidence: null,
    }])
  })
})
