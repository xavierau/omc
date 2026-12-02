'use client'

/**
 * BOOK-018 (spec AC-1, AC-2, UI Feedback States): the "Deposits to refund by
 * hand" list. Loaded with the page, whatever the booking mode, and again after
 * every close, whenever the page reloads its bookings (`reload`) and when the
 * window regains focus. Closing one is BOOK-017's "Refunded another way" move
 * on its booking, behind the same confirm step, sent once however often the
 * button is pressed. Success removes the row ("Marked as refunded"); a
 * conflict ("Already closed") reloads the list, so the row goes; any other
 * answer, a 404 included ("Couldn't save, try again"), keeps it. The answer
 * shows as a status line in the open list: the page toast would sit under the
 * list's backdrop.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { HandRefundDeposit } from '@/domain/ports/booking-deposit'
import { fetchHandRefunds, requestDepositMove, type DepositMoveOutcome } from './staff-booking-api'

export type HandRefundOutcome = 'done' | 'closed' | 'failed'

/** Review F6: a 404 is not "Already closed" (nothing says someone closed it). */
export function handRefundOutcome(outcome: DepositMoveOutcome): HandRefundOutcome {
  if (outcome.kind === 'done') return 'done'
  if (outcome.kind === 'conflict') return 'closed'
  return 'failed'
}

/**
 * Review F4: runs `work` unless a run is in flight (`flag` is a ref, so a second click in the same
 * render sees it at once). Returns false when it did not run.
 */
export async function runOnce(flag: { current: boolean }, work: () => Promise<void>): Promise<boolean> {
  if (flag.current) return false
  flag.current = true
  try {
    await work()
    return true
  } finally {
    flag.current = false
  }
}

export function useHandRefunds() {
  const [deposits, setDeposits] = useState<HandRefundDeposit[]>([])
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<HandRefundDeposit | null>(null)
  const [saving, setSaving] = useState(false)
  const [last, setLast] = useState<HandRefundOutcome | null>(null)
  // Review F4: state updates land after the next click can fire; the ref stops a second POST at once.
  const inFlight = useRef(false)

  const reload = useCallback(async () => {
    const next = await fetchHandRefunds()
    if (next) setDeposits(next)
  }, [])

  useEffect(() => {
    let live = true
    const load = () =>
      fetchHandRefunds().then((next) => {
        if (live && next) setDeposits(next)
      })
    void load()
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
  }, [])

  const confirm = useCallback(async () => {
    if (!confirming) return
    await runOnce(inFlight, async () => {
      setSaving(true)
      try {
        const outcome = handRefundOutcome(await requestDepositMove(confirming.bookingId, 'refunded-elsewhere'))
        if (outcome === 'done') setDeposits((cur) => cur.filter((d) => d.depositId !== confirming.depositId))
        setLast(outcome)
        setConfirming(null)
        if (outcome !== 'failed') await reload()
      } finally {
        setSaving(false)
      }
    })
  }, [confirming, reload])

  return {
    deposits,
    open,
    confirming,
    saving,
    last,
    reload,
    openList: () => {
      setLast(null)
      setOpen(true)
    },
    closeList: () => {
      setOpen(false)
      setConfirming(null)
      setLast(null)
    },
    ask: (deposit: HandRefundDeposit) => {
      setLast(null)
      setConfirming(deposit)
    },
    back: () => setConfirming(null),
    confirm,
  }
}

export type HandRefundsState = ReturnType<typeof useHandRefunds>
