/**
 * WAQ-017 AC-4: live eval of the two-question Decisions request (intent +
 * opt_out) through the real adapter, so the request shape is the one the
 * webhook sends. Sends only the phrases below; reads GEMINI_API_KEY from the
 * environment (or .env.local) and never prints it.
 *
 *   npx tsx scripts/opt-out-eval.ts
 *
 * Route column: what the webhook does with the message. A whole-message
 * keyword (STOP list) wins before any model call; otherwise the opt-out
 * thresholds decide (Route 1 >= 0.90 unsubscribe, Route 2 0.60–0.90 ask),
 * and 'today' = the normal reply (booking routing / agent / menu).
 */
import './load-env'
import { createDecisionsClassifier } from '@/infrastructure/gemini/decisions-client'
import { matchCommand } from '@/domain/services/command-keywords'
import { decideOptOut } from '@/domain/services/opt-out-decision'

const PHRASES = [
  'remove me from your list',
  'unsubscribe',
  'remove me from your marketing list',
  '唔好再send廣告俾我',
  '我想取消推廣訊息',
  'stop sending me promos',
  'please stop',
  'cancel my booking on Friday and stop sending me promotions',
  '可唔可以幫我取消星期六嘅訂位，同埋以後唔好再send廣告俾我',
  'how many points do I have? also please stop the promo messages',
  "I'd like to talk to the manager, and unsubscribe me",
  '取消訂位',
  '停車場喺邊',
  'can I stop by tomorrow?',
  'remove me from the waiting list',
  '唔該',
  '幾多錢一位',
  '星期六晚 4 位有冇位？',
  'stop',
  '我想退會',
]

let lastTokens: number | null = null
const tokenFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init)
  const body = (await res.clone().json().catch(() => null)) as { usage?: { total_tokens?: number } } | null
  lastTokens = body?.usage?.total_tokens ?? null
  return res
}

const fmt = (n: number | undefined) => (n === undefined ? '-' : n.toFixed(3))

async function main() {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set')
  const classifier = createDecisionsClassifier({ fetchImpl: tokenFetch, timeoutMs: 10_000 })
  console.log('phrase | intent (conf) | opt_out (conf) | model route | keyword | webhook route | tokens | ms')
  for (const text of PHRASES) {
    lastTokens = null
    const started = Date.now()
    const result = await classifier.classify(text)
    const ms = Date.now() - started
    const intent = result.ok ? `${result.label} (${fmt(result.confidence)})` : `error:${result.reason}`
    const o = result.optOut
    const optOut = o?.ok ? `${o.label} (${fmt(o.confidence)})` : 'parse/none'
    const model = decideOptOut(result)
    const modelRoute = model === 'unsubscribe' ? 'Route 1' : model === 'ask' ? 'Route 2' : 'today'
    const keyword = matchCommand(text) ?? '-'
    const webhook = keyword === 'STOP' ? 'STOP keyword (no model)' : modelRoute
    console.log(`${text} | ${intent} | ${optOut} | ${modelRoute} | ${keyword} | ${webhook} | ${lastTokens ?? '-'} | ${ms}`)
  }
}

main().catch((err: Error) => {
  console.error(`eval failed: ${err.message}`)
  process.exit(1)
})
