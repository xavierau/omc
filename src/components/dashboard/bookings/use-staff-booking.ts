'use client'

/**
 * BOOK-013 S1–S3, S7: the Bookings page's staff actions. One form (new or
 * edit) with the rules prompt and the stale banner, one cancel dialog, the
 * Arrived / Undo moves, and the toast. Rows reach them through
 * StaffBookingContext (as BOOK-008's member actions), so every view (day
 * panel, table, cards, Today) offers the same menu without prop threading.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { BookingItem } from '@/hooks/use-bookings'
import type { BrokenRule } from '@/domain/services/staff-booking-rules'
import {
  cancelStaffBooking,
  createStaffBooking,
  editStaffBooking,
  fetchDepositLink,
  initialForm,
  requestCheckIn,
  requestDepositMove,
  saveBookingTable,
  type DepositMove,
  type TableSaveOutcome,
  type StaffBookingForm,
  type StaffMessage,
  type StaffSaveOutcome,
} from './staff-booking-api'

export interface FormState {
  mode: 'new' | 'edit'
  booking: BookingItem | null
  values: StaffBookingForm
  errors: Record<string, string>
  rules: BrokenRule[] | null
  /** AC-11 / AC-13: changed by someone else; nothing was saved. */
  stale: 'changed' | 'open_change' | null
  saving: boolean
}

/** BOOK-014 W4 (spec AC-13): what happens to a paid deposit when staff cancel. */
export type CancelDepositChoice = 'later' | 'refund' | 'keep'

export interface CancelState {
  booking: BookingItem
  notify: boolean
  saving: boolean
  stale: boolean
  deposit: CancelDepositChoice
}

export type ToastKind =
  | 'added' | 'updated' | 'cancelled' | 'throttled' | 'not_delivered' | 'failed' | 'off'
  // BOOK-014 W4: the deposit link after create, the deposit moves and Copy link.
  | 'deposit_sent' | 'deposit_not_sent' | 'payment_unavailable' | 'link_copied' | 'link_copy_failed'
  | 'refunded' | 'refund_started' | 'refund_failed' | 'kept' | 'deposit_conflict' | 'deposit_failed'
  // BOOK-017: Refunded another way.
  | 'refunded_elsewhere'
  // BOOK-022: the Table (gone = the booking changed or was removed; nothing saved).
  | 'table_saved' | 'table_gone'
export interface Toast {
  kind: ToastKind
  /** For "Booking added · Sat 21 Nov, 19:00, 6 pax". */
  booking?: BookingItem
  /** BOOK-014 W4: Copy link on the toast (the link was not delivered). */
  paymentUrl?: string
}

export interface StaffBookingActions {
  openNew(date: string): void
  openEdit(booking: BookingItem): void
  openCancel(booking: BookingItem): void
  checkIn(id: string, move: 'arrive' | 'undo'): Promise<void>
  checkInBusy: ReadonlySet<string>
  /** The id whose Arrived was refused last ("This booking changed"). */
  checkInRefused: string | null
  /** BOOK-014 W4 (spec AC-12, AC-13): Refund (or Retry) / Keep, and Copy link. */
  depositMove(id: string, move: DepositMove): Promise<void>
  /** BOOK-017: opens the confirm step of "Refunded another way". */
  openRefundedElsewhere(booking: BookingItem): void
  copyDepositLink(id: string): Promise<void>
  depositBusy: ReadonlySet<string>
  /** BOOK-022 (spec AC-1, AC-3): set / change / clear the table; a clash comes back for the control to ask Save anyway. */
  saveTable(id: string, table: string, confirmClash?: boolean): Promise<TableSaveOutcome>
}

const NOOP: StaffBookingActions = {
  openNew: () => {}, openEdit: () => {}, openCancel: () => {}, checkIn: async () => {}, checkInBusy: new Set(), checkInRefused: null,
  depositMove: async () => {}, openRefundedElsewhere: () => {}, copyDepositLink: async () => {}, depositBusy: new Set(),
  saveTable: async () => ({ kind: 'error' }),
}

/** BOOK-017: the confirm step of "Refunded another way" (an in-app dialog, not a browser confirm). */
export interface RefundedElsewhereState {
  booking: BookingItem
  saving: boolean
}

/** BOOK-017 R1 (review F7): a finished save closes its own dialog only, never one opened since for another booking. */
export function closeElsewhereFor(bookingId: string) {
  return (cur: RefundedElsewhereState | null): RefundedElsewhereState | null => (cur?.booking.id === bookingId ? null : cur)
}

export const StaffBookingContext = createContext<StaffBookingActions>(NOOP)
export const useStaffBookingActions = () => useContext(StaffBookingContext)

const TOAST_MS = 6000

/** The toast after a save: the message outcome wins over the plain success line (spec UI states). */
export function toastFor(saved: 'added' | 'updated' | 'cancelled', message: StaffMessage): ToastKind {
  if (message === 'not_delivered') return 'not_delivered'
  if (message === 'throttled') return 'throttled'
  return saved
}

/** What a save answer does to the open form; null = the form closes (saved). */
export function formAfter(form: FormState, outcome: StaffSaveOutcome): FormState | null {
  const done = { ...form, saving: false }
  switch (outcome.kind) {
    case 'saved':
      return null
    case 'invalid':
      return { ...done, errors: outcome.fields, rules: null }
    case 'rules':
      return { ...done, rules: outcome.rules }
    case 'stale':
    case 'not_found':
      return { ...done, stale: 'changed', rules: null }
    case 'open_change':
      return { ...done, stale: 'open_change', rules: null }
    default:
      return { ...done, rules: null }
  }
}

function useToast() {
  const [toast, setToast] = useState<Toast | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const show = useCallback((next: Toast) => {
    if (timer.current) clearTimeout(timer.current)
    setToast(next)
    timer.current = setTimeout(() => setToast(null), TOAST_MS)
  }, [])
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  return { toast, show, dismiss: () => setToast(null) }
}

function useCheckIn(refetch: () => Promise<void>) {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [refused, setRefused] = useState<string | null>(null)
  const checkIn = useCallback(async (id: string, move: 'arrive' | 'undo') => {
    setRefused(null)
    setBusy((prev) => new Set(prev).add(id))
    try {
      const outcome = await requestCheckIn(id, move)
      if (outcome.kind !== 'done') setRefused(id)
      await refetch()
    } finally {
      setBusy((prev) => new Set([...prev].filter((x) => x !== id)))
    }
  }, [refetch])
  return { checkIn, busy, refused }
}

/** BOOK-014 W4: the toast after a staff create that asked for a deposit (spec UI states). */
export function depositToastFor(message: StaffMessage): ToastKind {
  return message === 'delivered' ? 'deposit_sent' : 'deposit_not_sent'
}

const MOVE_TOAST = {
  refunded: 'refunded', refund_pending: 'refund_started', refund_failed: 'refund_failed', kept: 'kept', refunded_elsewhere: 'refunded_elsewhere',
} as const

/** BOOK-014 W4: the toast a deposit move answers with. */
export function depositMoveToast(outcome: Awaited<ReturnType<typeof requestDepositMove>>): ToastKind {
  if (outcome.kind === 'done') return MOVE_TOAST[outcome.deposit.status as keyof typeof MOVE_TOAST] ?? 'refund_started'
  if (outcome.kind === 'conflict' || outcome.kind === 'not_found') return 'deposit_conflict'
  return 'deposit_failed'
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function useDepositActions(refetch: () => Promise<void>, show: (t: Toast) => void) {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const track = useCallback(async (id: string, work: () => Promise<void>) => {
    setBusy((prev) => new Set(prev).add(id))
    try {
      await work()
    } finally {
      setBusy((prev) => new Set([...prev].filter((x) => x !== id)))
    }
  }, [])
  const move = useCallback(
    (id: string, m: DepositMove) =>
      track(id, async () => {
        show({ kind: depositMoveToast(await requestDepositMove(id, m)) })
        await refetch()
      }),
    [track, show, refetch]
  )
  const copyLink = useCallback(
    (id: string) =>
      track(id, async () => {
        const url = await fetchDepositLink(id)
        show({ kind: url && (await copyText(url)) ? 'link_copied' : 'link_copy_failed' })
      }),
    [track, show]
  )
  // BOOK-017: Refunded another way, after its confirm step; the dialog closes on any answer (the toast says it).
  const [elsewhere, setElsewhere] = useState<RefundedElsewhereState | null>(null)
  const confirmElsewhere = useCallback(async () => {
    if (!elsewhere || elsewhere.saving) return
    const { booking } = elsewhere
    setElsewhere({ booking, saving: true })
    await track(booking.id, async () => {
      show({ kind: depositMoveToast(await requestDepositMove(booking.id, 'refunded-elsewhere')) })
      setElsewhere(closeElsewhereFor(booking.id))
      await refetch()
    })
  }, [elsewhere, track, show, refetch])
  const openElsewhere = useCallback((booking: BookingItem) => setElsewhere({ booking, saving: false }), [])
  const closeElsewhere = useCallback(() => setElsewhere(null), [])
  return { move, copyLink, busy, elsewhere, openElsewhere, closeElsewhere, confirmElsewhere }
}

export function useStaffBooking(refetch: () => Promise<void>) {
  const [form, setForm] = useState<FormState | null>(null)
  const [cancel, setCancel] = useState<CancelState | null>(null)
  const { toast, show, dismiss } = useToast()
  const checkIn = useCheckIn(refetch)
  const deposit = useDepositActions(refetch, show)

  const open = (mode: FormState['mode'], booking: BookingItem | null, date: string) =>
    setForm({ mode, booking, values: initialForm(date, booking), errors: {}, rules: null, stale: null, saving: false })

  async function submit(override = false) {
    if (!form || form.saving) return
    setForm({ ...form, saving: true, errors: {} })
    const outcome =
      form.mode === 'new' || !form.booking
        ? await createStaffBooking(form.values, override)
        : await editStaffBooking(form.booking.id, form.values, form.booking.editVersion as number, override)
    setForm(formAfter(form, outcome))
    if (outcome.kind === 'saved' && outcome.paymentUrl) {
      // BOOK-014 W4 (spec AC-11): awaiting deposit; Copy link stays on the toast when the link did not go out.
      const kind = depositToastFor(outcome.message)
      show({ kind, booking: outcome.booking, ...(kind === 'deposit_not_sent' ? { paymentUrl: outcome.paymentUrl } : {}) })
      await refetch()
    } else if (outcome.kind === 'saved') {
      show({ kind: toastFor(form.mode === 'new' ? 'added' : 'updated', outcome.message), booking: outcome.booking })
      await refetch()
    } else if (outcome.kind === 'booking_off') show({ kind: 'off' })
    else if (outcome.kind === 'payment_unavailable') show({ kind: 'payment_unavailable' })
    else if (outcome.kind === 'error') show({ kind: 'failed' })
  }

  async function confirmCancel() {
    if (!cancel || cancel.saving) return
    setCancel({ ...cancel, saving: true })
    const outcome = await cancelStaffBooking(cancel.booking.id, cancel.booking.editVersion as number, cancel.notify && !!cancel.booking.phone)
    if (outcome.kind === 'saved') {
      setCancel(null)
      show({ kind: toastFor('cancelled', outcome.message), booking: outcome.booking })
      // BOOK-014 W4 (spec AC-13): the deposit decision staff picked, once the cancel is saved.
      if (cancel.deposit !== 'later') {
        const moved = await requestDepositMove(cancel.booking.id, cancel.deposit)
        show({ kind: depositMoveToast(moved) })
      }
    } else if (outcome.kind === 'error') {
      setCancel({ ...cancel, saving: false })
      show({ kind: 'failed' })
      return
    } else {
      setCancel({ ...cancel, saving: false, stale: true })
    }
    await refetch()
  }

  /** BOOK-022: "Table saved" and a reload on save; the control shows a clash or the length error itself. */
  async function saveTable(id: string, table: string, confirmClash = false): Promise<TableSaveOutcome> {
    const outcome = await saveBookingTable(id, table, confirmClash)
    if (outcome.kind === 'saved') {
      show({ kind: 'table_saved' })
      await refetch()
    } else if (outcome.kind === 'booking_off') show({ kind: 'off' })
    else if (outcome.kind === 'error') show({ kind: 'failed' })
    else if (outcome.kind === 'not_found') {
      show({ kind: 'table_gone' })
      await refetch()
    }
    return outcome
  }

  const actions: StaffBookingActions = {
    openNew: (date) => open('new', null, date),
    openEdit: (booking) => open('edit', booking, booking.bookingDate),
    openCancel: (booking) => setCancel({ booking, notify: true, saving: false, stale: false, deposit: 'later' }),
    checkIn: checkIn.checkIn,
    checkInBusy: checkIn.busy,
    checkInRefused: checkIn.refused,
    depositMove: deposit.move,
    openRefundedElsewhere: deposit.openElsewhere,
    copyDepositLink: deposit.copyLink,
    depositBusy: deposit.busy,
    saveTable,
  }

  return {
    actions,
    form,
    setValues: (values: StaffBookingForm) => form && setForm({ ...form, values }),
    closeForm: () => setForm(null),
    submit,
    backFromRules: () => form && setForm({ ...form, rules: null }),
    reloadStale: async () => {
      setForm(null)
      await refetch()
    },
    cancel,
    setCancelNotify: (notify: boolean) => cancel && setCancel({ ...cancel, notify }),
    setCancelDeposit: (choice: CancelDepositChoice) => cancel && setCancel({ ...cancel, deposit: choice }),
    /** BOOK-014 W4: Copy link on the toast after create. */
    copyToastLink: async (url: string) => show({ kind: (await copyText(url)) ? 'link_copied' : 'link_copy_failed' }),
    closeCancel: () => setCancel(null),
    confirmCancel,
    /** BOOK-017: the "Refunded another way" confirm step. */
    refundedElsewhere: deposit.elsewhere,
    closeRefundedElsewhere: deposit.closeElsewhere,
    confirmRefundedElsewhere: deposit.confirmElsewhere,
    toast,
    dismissToast: dismiss,
  }
}

export type StaffBookingController = ReturnType<typeof useStaffBooking>
