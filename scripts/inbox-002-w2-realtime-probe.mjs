/**
 * INBOX-002 W2 threat R7 on real Supabase Realtime (this tree's local stack):
 * staff B of restaurant A receives A's signals; the restaurant-B admin and an
 * anon client subscribing with A's filter receive none. Prints ids/kinds only.
 *
 *   set -a; . ~/.config/inbox-002-w2/local-supabase.env; set +a; node scripts/inbox-002-w2-realtime-probe.mjs
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
const require = createRequire(import.meta.url)
const { createClient } = require('@supabase/supabase-js')
const env = Object.fromEntries(readFileSync(`${homedir()}/.config/inbox-002-w2/staff.env`, 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)))
const ids = JSON.parse(readFileSync(`${homedir()}/.config/inbox-002-w2/conversations.json`, 'utf8'))
const psql = (sql) => execFileSync('psql', ['-X', '-h', '127.0.0.1', '-p', '56162', '-U', 'postgres', '-d', 'postgres', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' } })

async function listener(label, email) {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
  if (email) {
    const { error } = await sb.auth.signInWithPassword({ email, password: env.W2_PASSWORD })
    if (error) throw new Error(`${label} login failed`)
  }
  await sb.realtime.setAuth()
  const got = []
  const status = []
  const filter = `restaurant_id=eq.${env.W2_RESTAURANT_A}`
  sb.channel(`probe-${label}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'inbox_live_signals', filter }, (p) => got.push(p.new?.kind))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'inbox_live_signals', filter }, (p) => got.push(p.new?.kind))
    .on('system', {}, (p) => status.push(`system:${p.status}`))
    .subscribe((s) => status.push(s))
  return { label, got, status }
}

const ls = [await listener('staff-B-of-A', env.W2_STAFF_B_EMAIL), await listener('admin-of-restaurant-B', env.W2_OTHER_EMAIL), await listener('anon', null)]
await new Promise((r) => setTimeout(r, 3000))
for (let i = 0; i < 3; i++) psql(`UPDATE inbox_conversations SET unread_count = unread_count + 1 WHERE id = '${ids.open}'`)
await new Promise((r) => setTimeout(r, 4000))
let ok = true
for (const l of ls) {
  const expectEvents = l.label === 'staff-B-of-A'
  const pass = expectEvents ? l.got.length > 0 : l.got.length === 0
  ok &&= pass
  console.log(`${pass ? 'PASS' : 'FAIL'} ${l.label}: events=${l.got.length} [${l.got.join(',')}] status=${l.status.join(',')}`)
}
process.exit(ok ? 0 : 1)
