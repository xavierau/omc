/**
 * EATS-005 (spec AC-3, threat R3): stamp card reward reconcile, every 5 minutes. Forge
 * Scheduled Job: scripts/cron/stamp-rewards.sh (deploy/README.md).
 * Bearer CRON_SECRET, as /api/cron/booking-reminders; an unset secret admits no one.
 * Issues the reward coupon of completed cards whose immediate issue failed or never ran;
 * the body carries counts only. A failed run is a 500 that names the step, without internals.
 */
import { NextRequest, NextResponse } from 'next/server'
import { reconcileStampRewards, stampRewardDeps } from '@/application/reconcile-stamp-rewards'

export const dynamic = 'force-dynamic'

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  return Boolean(secret) && request.headers.get('authorization') === `Bearer ${secret}`
}

type Step<T> = { ok: true; value: T } | { ok: false; error: string }

async function step<T>(label: string, error: string, run: () => Promise<T>): Promise<Step<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (err) {
    console.error(`[Cron] ${label} failed:`, (err as Error).name)
    return { ok: false, error }
  }
}

async function run(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const rewards = await step('stamp reward reconcile', 'Failed to reconcile stamp card rewards', () =>
    reconcileStampRewards(stampRewardDeps())
  )
  if (!rewards.ok) return NextResponse.json({ error: rewards.error }, { status: 500 })
  return NextResponse.json(rewards.value)
}

export const GET = run
export const POST = run
