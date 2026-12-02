'use client'

/**
 * BOOK-018 (spec AC-1, AC-2, UI Feedback States): the "Deposits to refund by
 * hand" list. Loaded once with the page and again after every close; closing
 * one is BOOK-017's "Refunded another way" move on its booking, behind the
 * same confirm step. Success removes the row ("Marked as refunded"); a
 * conflict ("Already closed") reloads the list, so the row goes; an error
 * ("Couldn't save, try again") keeps it.
 */
import { useCallback, useEffect, useState } from 'react'
import type { HandRefundDeposit } from '@/domain/ports/booking-deposit'
import { fetchHandRefunds, requestDepositMove, type DepositMoveOutcome } from './staff-booking-api'
import type { Toast, ToastKind } from './use-staff-booking'

export function handRefundToast(outcome: DepositMoveOutcome): ToastKind {
  if (outcome.kind === 'done') return 'hand_refund_done'
  if (outcome.kind === 'conflict' || outcome.kind === 'not_found') return 'hand_refund_closed'
  return 'hand_refund_failed'
}

export function useHandRefunds(show: (toast: Toast) => void) {
  const [deposits, setDeposits] = useState<HandRefundDeposit[]>([])
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<HandRefundDeposit | null>(null)
  const [saving, setSaving] = useState(false)

  const reload = useCallback(async () => {
    const next = await fetchHandRefunds()
    if (next) setDeposits(next)
  }, [])

  useEffect(() => {
    let live = true
    fetchHandRefunds().then((next) => {
      if (live && next) setDeposits(next)
    })
    return () => {
      live = false
    }
  }, [])

  const confirm = useCallback(async () => {
    if (!confirming || saving) return
    setSaving(true)
    const outcome = await requestDepositMove(confirming.bookingId, 'refunded-elsewhere')
    show({ kind: handRefundToast(outcome) })
    if (outcome.kind === 'done') setDeposits((cur) => cur.filter((d) => d.depositId !== confirming.depositId))
    setConfirming(null)
    setSaving(false)
    if (outcome.kind !== 'error') await reload()
  }, [confirming, saving, show, reload])

  return {
    deposits,
    open,
    confirming,
    saving,
    openList: () => setOpen(true),
    closeList: () => {
      setOpen(false)
      setConfirming(null)
    },
    ask: (deposit: HandRefundDeposit) => setConfirming(deposit),
    back: () => setConfirming(null),
    confirm,
  }
}

export type HandRefundsState = ReturnType<typeof useHandRefunds>
