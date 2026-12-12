// BOOK-001 W2-04 / W2-05 (R9, R12): the Decisions API adapter.
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  buildDecisionsRequest,
  createDecisionsClassifier,
  parseDecisionsResponse,
  DECISIONS_URL,
  INTENT_CRITERIA,
  OPT_OUT_CRITERIA,
} from '../decisions-client'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

function client(respond: (init: RequestInit) => Promise<Response>, apiKey: string | null = 'k-123') {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return respond(init)
  })
  const classifier = createDecisionsClassifier({ fetchImpl: fetchImpl as unknown as typeof fetch, getApiKey: () => apiKey ?? undefined })
  return { classifier, calls, fetchImpl }
}

describe('W2-05 R9: request builder', () => {
  it('has only model, input (the truncated text) and the question', () => {
    const body = buildDecisionsRequest('  想訂位  ')
    expect(Object.keys(body).sort()).toEqual(['input', 'model', 'questions'])
    expect(body.model).toBe('gemini-decision-1')
    expect(body.input).toBe('想訂位')
    expect(Object.keys(body.questions).sort()).toEqual(['intent', 'opt_out'])
    expect(body.questions.intent.type).toBe('choice')
    expect(body.questions.opt_out.type).toBe('choice')
  })

  it('offers exactly the four non-positional options, each described', () => {
    const { criteria } = buildDecisionsRequest('x').questions.intent
    expect(Object.keys(criteria).sort()).toEqual(['booking', 'loyalty', 'other', 'talk_to_staff'])
    for (const description of Object.values(criteria)) expect(description.length).toBeGreaterThan(20)
  })

  it('the wire request carries no phone, name, member id, restaurant name or history; key only in the header', async () => {
    const { classifier, calls } = client(async () => json(200, { answers: { intent: { choice: 'other', confidence: 0.9 } } }))
    await classifier.classify('hello')
    const { url, init } = calls[0]
    expect(url).toBe(DECISIONS_URL)
    expect(url).not.toContain('k-123')
    expect(url).not.toContain('key=')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('k-123')
    const body = JSON.parse(String(init.body))
    expect(body).toEqual(buildDecisionsRequest('hello'))
    const wire = String(init.body)
    // The port takes only the text, so nothing else can reach the wire; check concrete values anyway.
    for (const pii of ['+852', '91234567', 'Demo Cafe', 'member-uuid', 'k-123']) expect(wire).not.toContain(pii)
    expect(Object.keys(body.questions.intent).sort()).toEqual(['criteria', 'instructions', 'type'])
    // Instructions and option text are static: the same for every diner and tenant.
    expect(JSON.stringify(body.questions.intent.criteria)).toBe(JSON.stringify(INTENT_CRITERIA))
    expect(Object.keys(body.questions.opt_out).sort()).toEqual(['criteria', 'instructions', 'type'])
    expect(JSON.stringify(body.questions.opt_out.criteria)).toBe(JSON.stringify(OPT_OUT_CRITERIA))
  })

  it('cuts a 5,000-char message to ≤ 1,000 chars, never splitting a surrogate pair', () => {
    expect(buildDecisionsRequest('a'.repeat(5000)).input).toHaveLength(1000)
    const emoji = buildDecisionsRequest('a' + '😀'.repeat(3000)).input
    expect(emoji.length).toBeLessThanOrEqual(1000)
    expect(emoji.endsWith('😀')).toBe(true)
  })
})

describe('response mapping', () => {
  it('reads answers.intent.choice and confidence', () => {
    expect(parseDecisionsResponse({
      answers: { intent: { type: 'choice', choice: 'booking', probabilities: { booking: 0.83 }, confidence: 0.83 } },
      usage: { total_tokens: 100 },
    })).toEqual({ ok: true, label: 'booking', confidence: 0.83, optOut: { ok: false, reason: 'parse' } })
  })

  it.each([
    ['no answers', {}],
    ['unknown label', { answers: { intent: { choice: 'billing', confidence: 0.9 } } }],
    ['confidence missing', { answers: { intent: { choice: 'booking' } } }],
    ['confidence out of range', { answers: { intent: { choice: 'booking', confidence: 1.4 } } }],
    ['null body', null],
  ])('%s → parse failure', (_, body) => {
    expect(parseDecisionsResponse(body)).toEqual({ ok: false, reason: 'parse', optOut: { ok: false, reason: 'parse' } })
  })
})

// WAQ-017 AC-2: one request, two questions; each answer parsed on its own.
describe('WAQ-017: the opt-out question', () => {
  const OPT_OUT_YES = 'The diner asks to stop receiving promotional or marketing messages from this restaurant: ' +
    "unsubscribe, opt out, remove me from the list, don't send ads or offers any more."
  const OPT_OUT_NO = 'Anything else, including cancelling or changing a booking, stopping or cancelling an order, ' +
    'asking about parking, or stopping by the restaurant.'

  it('asks exactly two questions: intent with its four labels, opt_out with the two owner labels', () => {
    const { questions } = buildDecisionsRequest('unsubscribe')
    expect(Object.keys(questions).sort()).toEqual(['intent', 'opt_out'])
    expect(Object.keys(questions.intent.criteria).sort()).toEqual(['booking', 'loyalty', 'other', 'talk_to_staff'])
    expect(questions.opt_out.criteria).toEqual({ opt_out: OPT_OUT_YES, no: OPT_OUT_NO })
  })

  it('keeps the intent option text unchanged', () => {
    expect(INTENT_CRITERIA.booking).toContain('table reservation')
    expect(INTENT_CRITERIA.talk_to_staff).toContain('not a reservation')
    expect(INTENT_CRITERIA.other).toContain('no clear request')
    expect(INTENT_CRITERIA.loyalty).toContain('points, stamps, rewards, coupons')
  })

  it('returns both answers from one response', () => {
    expect(parseDecisionsResponse({
      answers: {
        intent: { type: 'choice', choice: 'other', confidence: 0.9 },
        opt_out: { type: 'choice', choice: 'opt_out', probabilities: { opt_out: 0.97, no: 0.03 }, confidence: 0.97 },
      },
    })).toEqual({ ok: true, label: 'other', confidence: 0.9, optOut: { ok: true, label: 'opt_out', confidence: 0.97 } })
  })

  it.each([
    ['missing', undefined],
    ['unknown label', { choice: 'maybe', confidence: 0.9 }],
    ['confidence missing', { choice: 'opt_out' }],
    ['confidence out of range', { choice: 'no', confidence: -0.1 }],
  ])('a %s opt_out answer is a parse failure for that question only; intent stays usable', (_, optOut) => {
    expect(parseDecisionsResponse({ answers: { intent: { choice: 'booking', confidence: 0.8 }, opt_out: optOut } }))
      .toEqual({ ok: true, label: 'booking', confidence: 0.8, optOut: { ok: false, reason: 'parse' } })
  })

  it('a malformed intent answer still carries a usable opt_out answer', () => {
    expect(parseDecisionsResponse({ answers: { intent: { choice: 'billing' }, opt_out: { choice: 'opt_out', confidence: 0.95 } } }))
      .toEqual({ ok: false, reason: 'parse', optOut: { ok: true, label: 'opt_out', confidence: 0.95 } })
  })

  it('one fetch per classify call, carrying both questions', async () => {
    const { classifier, fetchImpl, calls } = client(async () => json(200, {
      answers: { intent: { choice: 'other', confidence: 0.6 }, opt_out: { choice: 'no', confidence: 0.99 } },
    }))
    const result = await classifier.classify('can I stop by tomorrow?')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(Object.keys(JSON.parse(String(calls[0].init.body)).questions).sort()).toEqual(['intent', 'opt_out'])
    expect(result).toEqual({ ok: true, label: 'other', confidence: 0.6, optOut: { ok: true, label: 'no', confidence: 0.99 } })
  })
})

describe('W2-04 R12: failures never throw', () => {
  afterEach(() => vi.useRealTimers())

  it.each<[string, () => Promise<Response>, string]>([
    ['400 safety', async () => json(400, { error: { code: 'safety', message: 'blocked' } }), 'safety'],
    ['400 prohibited_content', async () => json(400, { error: { code: 'prohibited_content' } }), 'safety'],
    ['400 limit', async () => json(400, { error: { message: 'input too long' } }), 'http_error'],
    ['429', async () => json(429, {}), 'http_error'],
    ['500', async () => json(500, {}), 'http_error'],
    ['network', async () => { throw new TypeError('fetch failed') }, 'network'],
    ['malformed JSON', async () => new Response('{nope', { status: 200 }), 'parse'],
  ])('%s → %s', async (_, respond, reason) => {
    const { classifier } = client(respond)
    expect(await classifier.classify('hi')).toEqual({ ok: false, reason })
  })

  it('missing key → no_key without a request', async () => {
    const { classifier, fetchImpl } = client(async () => json(200, {}), null)
    expect(await classifier.classify('hi')).toEqual({ ok: false, reason: 'no_key' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('aborts after 2,000 ms → timeout', async () => {
    vi.useFakeTimers()
    const { classifier } = client((init) => new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    const pending = classifier.classify('hi')
    await vi.advanceTimersByTimeAsync(1999)
    let settled = false
    void pending.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(await pending).toEqual({ ok: false, reason: 'timeout' })
  })
})
