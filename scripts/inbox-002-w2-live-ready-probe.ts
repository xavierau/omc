/**
 * INBOX-002 W2 r2 (review F3) on real Supabase Realtime (this tree's local
 * stack): staff B of restaurant A joins the inbox channel exactly as the page
 * does (inboxLiveFilters, token before the join, systemStatus mapping), and
 * every status is fed to the real live controller (startInboxLive). Prints a
 * timeline: the join ack (SUBSCRIBED) must leave the state 'connecting', the
 * postgres_changes `system` ok must come before 'live', and a signal after
 * 'live' must reach the controller. Ids, events and states only.
 *
 *   set -a; . ~/.config/inbox-002-w2/local-supabase.env; set +a; npx tsx scripts/inbox-002-w2-live-ready-probe.ts
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { createClient } from '@supabase/supabase-js'
import { startInboxLive, LIVE_READY, type LiveState } from '../src/hooks/inbox-live'
import { inboxLiveFilters, systemStatus } from '../src/lib/inbox-live-channel'

const env = Object.fromEntries(readFileSync(`${homedir()}/.config/inbox-002-w2/staff.env`, 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
const ids = JSON.parse(readFileSync(`${homedir()}/.config/inbox-002-w2/conversations.json`, 'utf8'))
const psql = (sql: string) => execFileSync('psql', ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '56162', '-U', 'postgres', '-d', 'postgres', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' } })

async function main() {
const t0 = Date.now()
const timeline: string[] = []
const log = (line: string) => timeline.push(`+${String(Date.now() - t0).padStart(5)} ms  ${line}`)
const states: LiveState[] = []
let stateAtJoin: LiveState | 'connecting' = 'connecting'
let refetches = { list: 0, thread: 0 }

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } })
const { error } = await sb.auth.signInWithPassword({ email: env.W2_STAFF_B_EMAIL, password: env.W2_PASSWORD })
if (error) throw new Error('staff B login failed')
await sb.realtime.setAuth()

const stop = startInboxLive({
  subscribe: ({ onSignal, onStatus }) => {
    let ch = sb.channel(`probe-live-ready-${Math.random().toString(36).slice(2, 8)}`)
    for (const filter of inboxLiveFilters(env.W2_RESTAURANT_A)) {
      ch = ch.on('postgres_changes', filter, (p) => {
        log(`signal ${filter.event} conversation=${(p.new as { conversation_id?: string })?.conversation_id ?? '?'}`)
        onSignal((p.new as { conversation_id?: string })?.conversation_id ?? null)
      })
    }
    ch = ch.on('system', {}, (p) => {
      const status = systemStatus(p)
      log(`frame system extension=${(p as { extension?: string }).extension} status=${(p as { status?: string }).status} → forwarded ${status ?? '(nothing)'}`)
      if (status) onStatus(status)
    })
    ch.subscribe((s) => {
      log(`frame join ack ${s} → forwarded ${s}; state now ${states.at(-1) ?? 'connecting'}`)
      if (s === 'SUBSCRIBED') stateAtJoin = states.at(-1) ?? 'connecting'
      onStatus(s)
    })
    return () => void sb.removeChannel(ch)
  },
  refetchList: () => void refetches.list++,
  refetchThread: () => void refetches.thread++,
  openConversationId: () => ids.open,
  onState: (s) => {
    states.push(s)
    log(`state → ${s} (list refetches so far ${refetches.list}, thread ${refetches.thread})`)
  },
})

await new Promise((r) => setTimeout(r, 3000))
const atLive = { ...refetches }
refetches = { list: 0, thread: 0 }
psql(`UPDATE inbox_conversations SET unread_count = unread_count + 1 WHERE id = '${ids.open}'`)
await new Promise((r) => setTimeout(r, 3000))
stop()
await sb.auth.signOut()

const okIndex = timeline.findIndex((l) => l.includes(`forwarded ${LIVE_READY}`))
const liveIndex = timeline.findIndex((l) => l.includes('state → live'))
const checks = [
  ['the join ack left the state connecting', stateAtJoin === 'connecting'],
  ['the postgres_changes system ok arrived', okIndex >= 0],
  ['the ok came before live', okIndex >= 0 && liveIndex > okIndex],
  ['live caught up with exactly one list and one thread refetch', atLive.list === 1 && atLive.thread === 1],
  ['a signal after live reached the controller (list refetch)', refetches.list >= 1],
] as const
console.log(timeline.join('\n'))
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
process.exit(checks.every(([, ok]) => ok) ? 0 : 1)
}

void main()
