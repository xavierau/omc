/**
 * INBOX-001 R12 (AC-13): the daily retention sweep — inbox bodies after 90
 * days, conversations 12 months after their last message, whatsapp_messages
 * text and raw payloads after 90 days. Forge Scheduled Job: W3's deploy brief.
 * Bearer CRON_SECRET, as /api/cron/booking-retention; an unset secret admits no one.
 * INBOX-003 D7: also the stored media objects (deleted first) and orphans; counts-only log line.
 * W1a-fix1 F1: then the stale-pending media sweep (also every 5 minutes on the worker); its
 * failure is logged and never fails the prune.
 */
import { NextRequest, NextResponse } from 'next/server'
import { pruneInbox, type InboxMediaPruneDeps } from '@/application/inbox/prune-inbox'
import { runInboxPrune } from '@/infrastructure/supabase/repositories/inbox-message-repository'
import { inboxMediaRetention } from '@/infrastructure/supabase/repositories/inbox-media-repository'
import { inboxMediaLister, inboxMediaObjects } from '@/infrastructure/supabase/storage/inbox-media-store'
import { staleMediaSweeper } from '@/app/api/webhooks/whatsapp/inbox-media-enqueue'

export const dynamic = 'force-dynamic'

/** Counts only (R6, R8). */
function pruneLog(level: 'info' | 'warn' | 'error', event: string, data: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...data })
  if (level === 'error') console.error(line)
  else console.log(line)
}

function mediaPruneDeps(): InboxMediaPruneDeps {
  return { retention: inboxMediaRetention, objects: inboxMediaObjects, lister: inboxMediaLister, now: () => new Date(), log: pruneLog }
}

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  return Boolean(secret) && request.headers.get('authorization') === `Bearer ${secret}`
}

/** Requeued count; 0 when the sweep itself failed (logged by name only). */
async function sweepStaleMedia(): Promise<number> {
  try {
    return (await staleMediaSweeper(pruneLog)()).requeued
  } catch (error) {
    pruneLog('error', 'inbox.media_sweep_failed', { error: error instanceof Error && error.message.startsWith('inbox.') ? error.message : 'unknown' })
    return 0
  }
}

async function run(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const report = await pruneInbox(runInboxPrune, mediaPruneDeps())
    return NextResponse.json({ ...report, staleMediaRequeued: await sweepStaleMedia() })
  } catch (error) {
    console.error('[Cron] inbox prune failed:', (error as Error).name)
    return NextResponse.json({ error: 'Failed to prune the inbox' }, { status: 500 })
  }
}

export const GET = run
export const POST = run
