// BOOK-014: in-memory deposit ports with the same rules as migration 097's
// RPCs (booking-deposits.db.test.ts proves the SQL): every transition is a
// check-and-write in one tick, so of two interleaved calls exactly one wins;
// awaiting_deposit holds seats and counts toward the per-phone cap; the lapse
// uses the "database" clock; each move appends one deposit event with its actor.
// Refund ids are kept per attempt (booking_deposit_refund_attempts) and a refund
// webhook settles only through the attempt that made its id (review finding 2).
// W6-fix: a webhook with no refund id settles nothing (F1); a provider-side full
// refund settles only a paid deposit with no attempt (F7); late-payment refunds
// that failed are claimed again with backoff and a cap (F2).
// BOOK-017 (098): a failed attempt's reason, noted once; card_unavailable marks
// the deposit; refund_failed -> refunded_elsewhere by staff (CAS, one event).
// R1: a finish with `failure` stores it in the same write; the late claim skips
// a deposit whose card is unavailable.
// BOOK-018 (101): a late-payment refund_failed deposit whose card is unavailable,
// or whose sweep used its last attempt, can be closed refunded_elsewhere too, and
// is listed for staff (listHandRefunds).
import { randomUUID } from 'crypto'
import type { BookingRequest, BookingStatus, NewBookingRequest } from '@/domain/entities/booking-request'
import { handRefundReasonOf, refundFailureOf, type BookingDeposit, type DepositActor, type DepositStatus, type NewDepositHold } from '@/domain/entities/booking-deposit'
import type { MerchantPaymentAccount } from '@/domain/entities/merchant-payment-account'
import type {
  AttemptProviderStatus,
  BeginRefundArgs,
  BookingDepositStore,
  DepositBookingWriter,
  FinishRefundArgs,
  HandRefundDeposit,
  HandRefundDepositReader,
  InsertWithDepositResult,
  KeepDepositArgs,
  MarkDepositPaidResult,
  MarkRefundedElsewhereArgs,
  MerchantPaymentAccountReader,
  PaymentLog,
  PendingRefundToReread,
  WebhookClaimStore,
} from '@/domain/ports/booking-deposit'
import type { PaymentProviderCode, ProviderRefund, ProviderRefundFailure } from '@/domain/ports/payment-gateway'
import type { RoomCheck } from '@/domain/services/booking-room'
import { seatedPeak } from './seated-peak'

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

export interface FakeDepositEvent {
  depositId: string
  type: string
  actor: DepositActor['kind']
  userId: string | null
  ref: string | null
}

/** refundFailure is derived on every read (098 refund_card_unavailable + the status), as the repository maps it. */
type StoredDeposit = Omit<BookingDeposit, 'refundFailure'> & { linkTokenHash: string }

const SEAT_STATUSES: readonly BookingStatus[] = ['pending', 'confirmed', 'awaiting_deposit']
const CAP_STATUSES: readonly BookingStatus[] = ['pending', 'awaiting_deposit']

export class FakeDepositLedger implements BookingDepositStore, DepositBookingWriter, HandRefundDepositReader {
  readonly bookings = new Map<string, BookingRequest>()
  readonly deposits = new Map<string, StoredDeposit>()
  readonly events: FakeDepositEvent[] = []
  /** Seats per slot when the RoomCheck gives none. */
  defaultSlotLimit: number | null = null
  /** Throws on the next call of a method (a database error). */
  failNext: keyof BookingDepositStore | null = null
  /** deposit id -> attempt -> the refund id the provider returned for it (null until known). */
  readonly refundAttempts = new Map<string, Map<number, string | null>>()
  /** deposit id -> last change, by the "database" clock (updated_at). */
  private readonly updatedAt = new Map<string, number>()
  /** `${deposit id}:${attempt}` -> when the attempt was claimed (booking_deposit_refund_attempts.created_at). */
  private readonly attemptClaimedAt = new Map<string, number>()

  constructor(readonly dbNow: () => Date = () => new Date()) {}

  private touch(d: StoredDeposit) {
    this.updatedAt.set(d.id, this.dbNow().getTime())
  }

  private claimAttempt(d: StoredDeposit) {
    this.attemptsOf(d.id).set(d.refundAttempts, null)
    this.attemptClaimedAt.set(`${d.id}:${d.refundAttempts}`, this.dbNow().getTime())
  }

  private attemptsOf(depositId: string): Map<number, string | null> {
    let refs = this.refundAttempts.get(depositId)
    if (!refs) {
      refs = new Map()
      this.refundAttempts.set(depositId, refs)
    }
    return refs
  }

  private maybeFail(op: keyof BookingDepositStore) {
    if (this.failNext === op) {
      this.failNext = null
      throw new Error(`fake ${op} failed`)
    }
  }

  private event(d: StoredDeposit, type: string, actor: DepositActor['kind'], userId: string | null = null, ref: string | null = null) {
    this.events.push({ depositId: d.id, type, actor, userId, ref })
    this.touch(d)
  }

  private copy(d: StoredDeposit): BookingDeposit {
    const { linkTokenHash: _hash, ...rest } = d
    void _hash
    return { ...rest, amount: { ...rest.amount }, refundFailure: refundFailureOf(d.status, this.cardUnavailable.has(d.id)) }
  }

  /** BOOK-017: `${deposit id}:${attempt}` -> its failure_reason (098). */
  private readonly failureReasons = new Map<string, ProviderRefundFailure>()
  /** BOOK-017: deposits with refund_card_unavailable (098). */
  private readonly cardUnavailable = new Set<string>()

  /** BOOK-017: a deposit as every read returns it (with its derived refundFailure). */
  deposit(id: string): BookingDeposit | undefined {
    const d = this.deposits.get(id)
    return d ? this.copy(d) : undefined
  }

  /** BOOK-017: an attempt's stored failure reason, or null. */
  failureReasonOf(depositId: string, attempt: number): ProviderRefundFailure | null {
    return this.failureReasons.get(`${depositId}:${attempt}`) ?? null
  }

  guests(date: string, time: string, restaurantId?: string): number {
    return [...this.bookings.values()]
      .filter((b) => b.bookingDate === date && b.bookingTime === time && SEAT_STATUSES.includes(b.status) && (!restaurantId || b.restaurantId === restaurantId))
      .reduce((sum, b) => sum + b.partySize, 0)
  }

  booking(id: string): BookingRequest | undefined {
    return this.bookings.get(id)
  }

  /** Move a booking the way another path would (decline, cancel, no-show). */
  setBookingStatus(id: string, status: BookingStatus) {
    const b = this.bookings.get(id)
    if (!b) throw new Error(`fake booking ${id} not found`)
    this.bookings.set(id, { ...b, status, decidedAt: b.decidedAt ?? new Date().toISOString() })
  }

  eventsOf(depositId: string): string[] {
    return this.events.filter((e) => e.depositId === depositId).map((e) => `${e.type}:${e.actor}`)
  }

  /**
   * BOOK-014 W4: a booking written elsewhere (097 staff_create_deposit_booking) and its awaiting deposit, 'created' by `userId`.
   * W5: `userId` null = 'created' by the system (097 promote_agent_booking_to_deposit).
   */
  adoptHold(booking: BookingRequest, hold: NewDepositHold, userId: string | null): BookingDeposit {
    const deposit: StoredDeposit = {
      id: hold.id, restaurantId: booking.restaurantId, bookingId: booking.id, providerCode: hold.providerCode, accountId: hold.accountId,
      providerAccountId: hold.providerAccountId, amount: { ...hold.amount }, status: 'awaiting', holdExpiresAt: hold.holdExpiresAt,
      providerSessionId: null, sessionUrl: null, providerPaymentRef: null, paidAt: null, refundRef: null, refundReason: null,
      refundAttempts: 0, decidedBy: null, decidedAt: null, createdAt: new Date().toISOString(), linkTokenHash: hold.linkTokenHash,
    }
    this.bookings.set(booking.id, { ...booking })
    this.deposits.set(deposit.id, deposit)
    if (userId === null) this.event(deposit, 'created', 'system')
    else this.event(deposit, 'created', 'user', userId)
    return this.copy(deposit)
  }

  // ---- DepositBookingWriter ------------------------------------------------

  async insertWithDeposit(request: NewBookingRequest, check: RoomCheck, hold: NewDepositHold, maxPending: number | null): Promise<InsertWithDepositResult> {
    await tick()
    const all = [...this.bookings.values()].filter((b) => b.restaurantId === request.restaurantId)
    if (maxPending !== null && all.filter((b) => b.phone === request.phone && CAP_STATUSES.includes(b.status)).length >= maxPending) {
      return { ok: false, refusal: { kind: 'pending_cap' } }
    }
    const limit = check.perSlot ?? this.defaultSlotLimit
    // BOOK-019 (099): with a dining time, the most guests seated during the stay.
    const guests = check.tableMinutes === null
      ? this.guests(request.bookingDate, request.bookingTime, request.restaurantId)
      : seatedPeak([...this.bookings.values()].filter((b) => b.restaurantId === request.restaurantId && b.bookingDate === request.bookingDate && SEAT_STATUSES.includes(b.status)), request.bookingTime, check.tableMinutes)
    if (limit !== null && guests + request.partySize > limit) {
      return { ok: false, refusal: { kind: 'full', scope: 'slot', guests, limit } }
    }
    const booking: BookingRequest = {
      id: randomUUID(), restaurantId: request.restaurantId, memberId: request.memberId, phone: request.phone, name: request.name,
      partySize: request.partySize, bookingDate: request.bookingDate, bookingTime: request.bookingTime, notes: request.notes,
      status: 'awaiting_deposit', declineReason: null, decidedBy: null, decidedAt: null, source: request.source,
      campaignId: request.campaignId, createdAt: new Date().toISOString(), decisionMessageStatus: null,
    }
    const deposit: StoredDeposit = {
      id: hold.id, restaurantId: request.restaurantId, bookingId: booking.id, providerCode: hold.providerCode, accountId: hold.accountId,
      providerAccountId: hold.providerAccountId, amount: { ...hold.amount }, status: 'awaiting', holdExpiresAt: hold.holdExpiresAt,
      providerSessionId: null, sessionUrl: null, providerPaymentRef: null, paidAt: null, refundRef: null, refundReason: null,
      refundAttempts: 0, decidedBy: null, decidedAt: null, createdAt: new Date().toISOString(), linkTokenHash: hold.linkTokenHash,
    }
    if ([...this.deposits.values()].some((d) => d.linkTokenHash === hold.linkTokenHash || d.id === hold.id)) throw new Error('fake unique violation')
    this.bookings.set(booking.id, booking)
    this.deposits.set(deposit.id, deposit)
    this.event(deposit, 'created', 'system')
    return { ok: true, booking: { ...booking }, deposit: this.copy(deposit) }
  }

  /** A staff-made hold (W4 writes these; tests seed them). */
  seedStaffHold(args: { restaurantId: string; createdBy: string; hold: NewDepositHold; partySize?: number }): { booking: BookingRequest; deposit: BookingDeposit } {
    const booking: BookingRequest = {
      id: randomUUID(), restaurantId: args.restaurantId, memberId: null, phone: '+85290000000', name: 'staff', partySize: args.partySize ?? 2,
      bookingDate: '2026-12-24', bookingTime: '19:00', notes: null, status: 'awaiting_deposit', declineReason: null, decidedBy: null,
      decidedAt: null, source: 'staff', campaignId: null, createdAt: new Date().toISOString(), decisionMessageStatus: null, createdBy: args.createdBy,
    }
    const deposit: StoredDeposit = {
      id: args.hold.id, restaurantId: args.restaurantId, bookingId: booking.id, providerCode: args.hold.providerCode, accountId: args.hold.accountId,
      providerAccountId: args.hold.providerAccountId, amount: { ...args.hold.amount }, status: 'awaiting', holdExpiresAt: args.hold.holdExpiresAt,
      providerSessionId: null, sessionUrl: null, providerPaymentRef: null, paidAt: null, refundRef: null, refundReason: null, refundAttempts: 0,
      decidedBy: null, decidedAt: null, createdAt: new Date().toISOString(), linkTokenHash: args.hold.linkTokenHash,
    }
    this.bookings.set(booking.id, booking)
    this.deposits.set(deposit.id, deposit)
    this.event(deposit, 'created', 'system')
    return { booking: { ...booking }, deposit: this.copy(deposit) }
  }

  // ---- BookingDepositStore -------------------------------------------------

  async findBySession(providerCode: PaymentProviderCode, sessionRef: string) {
    await tick()
    const d = [...this.deposits.values()].find((x) => x.providerCode === providerCode && x.providerSessionId === sessionRef)
    return d ? this.copy(d) : null
  }

  async findByPaymentRef(providerCode: PaymentProviderCode, paymentRef: string) {
    await tick()
    const d = [...this.deposits.values()].find((x) => x.providerCode === providerCode && x.providerPaymentRef === paymentRef)
    return d ? this.copy(d) : null
  }

  async findByLinkTokenHash(hash: string) {
    await tick()
    const d = [...this.deposits.values()].find((x) => x.linkTokenHash === hash)
    return d ? this.copy(d) : null
  }

  async findByBookingForRestaurant(restaurantId: string, bookingId: string) {
    await tick()
    const d = [...this.deposits.values()].find((x) => x.restaurantId === restaurantId && x.bookingId === bookingId)
    return d ? this.copy(d) : null
  }

  async attachSession(depositId: string, session: { sessionRef: string; url: string }) {
    this.maybeFail('attachSession')
    await tick()
    const d = this.deposits.get(depositId)
    if (!d || d.status !== 'awaiting' || d.providerSessionId !== null) return null
    if ([...this.deposits.values()].some((x) => x.providerSessionId === session.sessionRef)) throw new Error('fake unique violation')
    d.providerSessionId = session.sessionRef
    d.sessionUrl = session.url
    this.event(d, 'session_created', 'system', null, session.sessionRef)
    return this.copy(d)
  }

  private lapseLocked(d: StoredDeposit, type: string, actor: DepositActor['kind']): boolean {
    const b = this.bookings.get(d.bookingId)
    if (b && b.status === 'awaiting_deposit') this.bookings.set(b.id, { ...b, status: 'lapsed' })
    if (d.status !== 'awaiting') return false
    d.status = 'lapsed'
    this.event(d, type, actor)
    return true
  }

  async abandon(depositId: string) {
    this.maybeFail('abandon')
    await tick()
    const d = this.deposits.get(depositId)
    if (!d || d.status !== 'awaiting') return null
    return this.lapseLocked(d, 'session_failed', 'system') ? this.copy(d) : null
  }

  async lapseExpired(limit: number, depositId?: string) {
    this.maybeFail('lapseExpired')
    await tick()
    const now = this.dbNow().getTime()
    const due = [...this.deposits.values()]
      .filter((d) => d.status === 'awaiting' && Date.parse(d.holdExpiresAt) < now && (!depositId || d.id === depositId))
      .sort((a, b) => a.holdExpiresAt.localeCompare(b.holdExpiresAt))
      .slice(0, Math.max(limit, 0))
    return due.filter((d) => this.lapseLocked(d, 'lapsed', 'cron')).map((d) => this.copy(d))
  }

  async markPaid(args: { depositId: string; paymentRef: string; at: Date }): Promise<MarkDepositPaidResult> {
    this.maybeFail('markPaid')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (!d) return { outcome: 'not_found' }
    if (d.status === 'awaiting') {
      const b = this.bookings.get(d.bookingId)
      if (b && b.status === 'awaiting_deposit') {
        const staff = b.source === 'staff'
        const booking: BookingRequest = {
          ...b,
          status: staff ? 'confirmed' : 'pending',
          decidedAt: staff ? args.at.toISOString() : null,
          decidedBy: staff ? (b.createdBy ?? null) : null,
        }
        this.bookings.set(b.id, booking)
        d.status = 'paid'
        d.providerPaymentRef = args.paymentRef
        d.paidAt = args.at.toISOString()
        this.event(d, 'paid', 'provider', null, args.paymentRef)
        return { outcome: 'paid', deposit: this.copy(d), booking: { ...booking } }
      }
      this.lapseLocked(d, 'lapsed', 'system')
    }
    if (d.status === 'lapsed' && d.providerPaymentRef === null) {
      d.status = 'refund_pending'
      d.refundReason = 'late_payment'
      d.providerPaymentRef = args.paymentRef
      d.paidAt = args.at.toISOString()
      d.refundAttempts += 1
      this.claimAttempt(d)
      this.event(d, 'late_payment', 'provider', null, args.paymentRef)
      this.event(d, 'refund_requested', 'system')
      return { outcome: 'late', deposit: this.copy(d) }
    }
    return { outcome: 'duplicate', deposit: this.copy(d) }
  }

  async beginRefund(args: BeginRefundArgs) {
    this.maybeFail('beginRefund')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (!d || d.restaurantId !== args.restaurantId || d.status !== args.from) return null
    if (args.from === 'paid') {
      const b = this.bookings.get(d.bookingId)
      if (!b || b.restaurantId !== args.restaurantId || !args.bookingStatuses.includes(b.status)) return null
      d.refundReason = args.reason
      d.decidedBy = args.actor.kind === 'user' ? args.actor.userId : null
      d.decidedAt = args.at.toISOString()
    }
    d.status = 'refund_pending'
    d.refundAttempts += 1
    d.refundRef = null
    this.claimAttempt(d)
    this.event(d, 'refund_requested', args.actor.kind, args.actor.kind === 'user' ? args.actor.userId : null)
    return this.copy(d)
  }

  /**
   * BOOK-017 R1 (098 finish_booking_deposit_refund_with_failure): with `failure`, the reason is stored
   * in the same write as the move (also when nothing else changed), and the row returned carries it.
   */
  async finishRefund(args: FinishRefundArgs) {
    this.maybeFail('finishRefund')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (!d) return null
    const moved = this.settleRefund(d, args)
    if (args.failure && args.outcome === 'refund_failed' && args.refundRef) this.storeFailure(d, args.refundRef, args.failure)
    return moved ? this.copy(d) : null
  }

  /** The 097 finish under the row lock: true when the deposit's status changed. */
  private settleRefund(d: StoredDeposit, args: FinishRefundArgs): boolean {
    const refs = this.attemptsOf(d.id)
    let attempt: number
    if (args.attempt !== null) {
      // The refund call of that attempt: records its id first.
      this.noteRef(d, args.attempt, args.refundRef)
      attempt = args.attempt
      // W6d r2: an answer naming no refund settles only an attempt that has no refund id.
      if (args.refundRef === null && refs.get(attempt)) return false
    } else if (args.refundRef === null) {
      // W6-fix F1: a webhook naming no refund settles none of ours.
      return false
    } else {
      const found = [...refs].find(([, ref]) => ref === args.refundRef)?.[0]
      if (found === undefined) return false
      // W6c/W6d backstop: a refund the provider already reported failed never succeeds later.
      if (args.outcome === 'refunded' && this.providerFailed(d.id, args.refundRef)) return false
      attempt = found
    }
    if (!this.setAttemptStatus(d.id, attempt, args.outcome === 'refunded' ? 'succeeded' : 'failed')) return false
    const before = d.status
    this.settleFromAttempts(d, args.actor, args.refundRef)
    return d.status !== before
  }

  /** W6d r2: deposit id:attempt -> the provider status of that attempt's refund (missing = unknown). */
  readonly attemptStatus = new Map<string, AttemptProviderStatus>()

  private statusOf(depositId: string, attempt: number): AttemptProviderStatus {
    return this.attemptStatus.get(`${depositId}:${attempt}`) ?? 'unknown'
  }

  /** Mirrors 097 booking_deposit_set_attempt_status: unknown/pending -> any; succeeded -> failed only; failed terminal. */
  private setAttemptStatus(depositId: string, attempt: number, status: Exclude<AttemptProviderStatus, 'unknown'>): boolean {
    if (!this.attemptsOf(depositId).has(attempt)) return false
    const current = this.statusOf(depositId, attempt)
    if (current === status) return false
    if (!(current === 'unknown' || current === 'pending' || (current === 'succeeded' && status === 'failed'))) return false
    this.attemptStatus.set(`${depositId}:${attempt}`, status)
    this.attemptStatusAt.set(`${depositId}:${attempt}`, this.dbNow().getTime())
    return true
  }

  /** W6f F2: `${deposit id}:${attempt}` -> when its provider status last changed (provider_status_at). */
  private readonly attemptStatusAt = new Map<string, number>()

  /** Mirrors 097 booking_deposit_note_refund_ref: first id wins per attempt; an id already noted on this deposit is not noted again. */
  private noteRef(d: StoredDeposit, attempt: number, refundRef: string | null) {
    if (refundRef === null || attempt < 1 || attempt > d.refundAttempts) return
    const refs = this.attemptsOf(d.id)
    if ([...refs.values()].includes(refundRef)) return
    if (!refs.get(attempt)) refs.set(attempt, refundRef)
  }

  /** Mirrors 097 booking_deposit_settle_from_attempts. */
  private settleFromAttempts(d: StoredDeposit, actor: DepositActor['kind'], eventRef: string | null) {
    if (d.status !== 'refund_pending' && d.status !== 'refund_failed' && d.status !== 'refunded') return
    const rows = [...this.attemptsOf(d.id)].map(([attempt, ref]) => ({ attempt, ref, status: this.statusOf(d.id, attempt) }))
    if (rows.length === 0) return
    const next: DepositStatus = rows.some((r) => r.status === 'succeeded')
      ? 'refunded'
      : rows.some((r) => r.status === 'unknown' || r.status === 'pending') ? 'refund_pending' : 'refund_failed'
    const latest = (st: AttemptProviderStatus) => rows.filter((r) => r.status === st && r.ref).sort((a, b) => b.attempt - a.attempt)[0]?.ref ?? null
    const ref = latest('succeeded') ?? latest('pending')
    if (next === d.status && (ref === null || ref === d.refundRef)) return
    const before = d.status
    d.status = next
    d.refundRef = ref ?? eventRef ?? d.refundRef
    if (next !== before && (next === 'refunded' || next === 'refund_failed')) {
      this.event(d, next === 'refunded' ? 'refund_succeeded' : 'refund_failed', actor, null, eventRef)
    } else {
      this.touch(d)
    }
  }

  private providerFailed(depositId: string, refundRef: string): boolean {
    return this.events.some((e) => e.depositId === depositId && e.type === 'refund_failed' && e.actor === 'provider' && e.ref === refundRef)
  }

  async recordRefundRef(args: { depositId: string; attempt: number; refundRef: string }) {
    this.maybeFail('recordRefundRef')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (!d) return
    this.noteRef(d, args.attempt, args.refundRef)
    // W6d r2: the provider answered with a refund, so the attempt is at least pending.
    if (this.attemptsOf(d.id).get(args.attempt) === args.refundRef) this.setAttemptStatus(d.id, args.attempt, 'pending')
    if (d.status === 'refund_pending' && d.refundAttempts === args.attempt && d.refundRef === null) d.refundRef = args.refundRef
  }

  /** Mirrors 097 adopt_booking_deposit_provider_refunds (W6d r2). */
  async adoptProviderRefunds(args: { depositId: string; attempt: number; refunds: readonly ProviderRefund[] }) {
    this.maybeFail('adoptProviderRefunds')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (!d || d.status !== 'refund_pending' || d.refundAttempts !== args.attempt) return null
    // W6e I-3 / W6f I-4: adopted only when exactly ONE pending or succeeded refund covers the deposit (same currency).
    const listedLive = args.refunds.filter((r) => r.status !== 'failed')
    const total = listedLive.filter((r) => r.amount.currency === d.amount.currency).reduce((sum, r) => sum + r.amount.amountMinor, 0)
    const full = listedLive.length === 1 && listedLive[0].amount.currency === d.amount.currency && listedLive[0].amount.amountMinor >= d.amount.amountMinor
    if (!full) {
      throw new Error(`adopt_booking_deposit_provider_refunds: partial total ${total} of ${d.amount.amountMinor} (${listedLive.length} live refunds)`)
    }
    const refs = this.attemptsOf(d.id)
    const order = { succeeded: 0, pending: 1, failed: 2 } as const
    for (const r of [...args.refunds].sort((a, b) => order[a.status] - order[b.status])) {
      const of = [...refs].find(([, ref]) => ref === r.refundRef)?.[0]
      if (of !== undefined) this.setAttemptStatus(d.id, of, r.status)
      else if (r.status !== 'failed' && refs.has(args.attempt) && !refs.get(args.attempt)) {
        this.noteRef(d, args.attempt, r.refundRef)
        this.setAttemptStatus(d.id, args.attempt, r.status)
      }
    }
    if (refs.has(args.attempt) && !refs.get(args.attempt)) this.setAttemptStatus(d.id, args.attempt, 'failed')
    const live = [...refs]
      .filter(([a, ref]) => ref && (this.statusOf(d.id, a) === 'succeeded' || this.statusOf(d.id, a) === 'pending'))
      .sort(([a], [b]) => Number(this.statusOf(d.id, b) === 'succeeded') - Number(this.statusOf(d.id, a) === 'succeeded') || b - a)
    this.settleFromAttempts(d, 'provider', live[0]?.[1] ?? null)
    return this.copy(d)
  }

  async listStalledRefunds(limit: number, olderThanMs: number) {
    this.maybeFail('listStalledRefunds')
    await tick()
    const cutoff = this.dbNow().getTime() - olderThanMs
    return [...this.deposits.values()]
      .filter((d) => d.status === 'refund_pending' && d.refundRef === null && (this.updatedAt.get(d.id) ?? 0) < cutoff)
      .sort((a, b) => (this.updatedAt.get(a.id) ?? 0) - (this.updatedAt.get(b.id) ?? 0))
      .slice(0, Math.max(limit, 0))
      .map((d) => this.copy(d))
  }

  /** Mirrors 097 pending_booking_deposit_refunds (W6f F2). */
  async listPendingRefunds(limit: number, olderThanMs: number): Promise<PendingRefundToReread[]> {
    this.maybeFail('listPendingRefunds')
    await tick()
    const cutoff = this.dbNow().getTime() - olderThanMs
    const found: Array<PendingRefundToReread & { at: number }> = []
    for (const d of this.deposits.values()) {
      if (d.status !== 'refund_pending') continue
      for (const [attempt, ref] of this.attemptsOf(d.id)) {
        const at = this.attemptStatusAt.get(`${d.id}:${attempt}`) ?? 0
        if (ref && this.statusOf(d.id, attempt) === 'pending' && at < cutoff) found.push({ deposit: this.copy(d), attempt, refundRef: ref, at })
      }
    }
    return found
      .sort((a, b) => a.at - b.at)
      .slice(0, Math.max(limit, 0))
      .map(({ deposit, attempt, refundRef }) => ({ deposit, attempt, refundRef }))
  }

  async refundAttemptOf(args: { depositId: string; refundRef: string }) {
    this.maybeFail('refundAttemptOf')
    await tick()
    const found = [...this.attemptsOf(args.depositId)].find(([, ref]) => ref === args.refundRef)
    return found ? found[0] : null
  }

  async settleProviderRefund(args: { depositId: string }) {
    this.maybeFail('settleProviderRefund')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (!d || d.status !== 'paid' || d.refundAttempts !== 0) return null
    d.status = 'refunded'
    d.refundReason = 'provider_dashboard'
    this.event(d, 'refund_succeeded', 'provider')
    return this.copy(d)
  }

  async claimLateRefundRetries(args: { limit: number; maxAttempts: number; baseMs: number; factor: number }) {
    this.maybeFail('claimLateRefundRetries')
    await tick()
    const now = this.dbNow().getTime()
    const claimedAt = (d: StoredDeposit) => this.attemptClaimedAt.get(`${d.id}:${d.refundAttempts}`) ?? this.updatedAt.get(d.id) ?? 0
    const due = [...this.deposits.values()]
      .filter(
        (d) =>
          d.status === 'refund_failed' && d.refundReason === 'late_payment' && !this.cardUnavailable.has(d.id) &&
          d.refundAttempts >= 1 && d.refundAttempts < args.maxAttempts &&
          claimedAt(d) <= now - args.baseMs * args.factor ** (d.refundAttempts - 1)
      )
      .sort((a, b) => claimedAt(a) - claimedAt(b))
      .slice(0, Math.max(args.limit, 0))
    for (const d of due) {
      d.status = 'refund_pending'
      d.refundAttempts += 1
      d.refundRef = null
      this.claimAttempt(d)
      this.event(d, 'refund_requested', 'cron')
    }
    return due.map((d) => this.copy(d))
  }

  async keep(args: KeepDepositArgs) {
    this.maybeFail('keep')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (!d || d.restaurantId !== args.restaurantId || d.status !== 'paid') return null
    const b = this.bookings.get(d.bookingId)
    if (!b || !args.bookingStatuses.includes(b.status)) return null
    d.status = 'kept'
    d.decidedBy = args.actorUserId
    d.decidedAt = args.at.toISOString()
    this.event(d, 'kept', 'user', args.actorUserId)
    return this.copy(d)
  }

  /** Mirrors 098 note_booking_deposit_refund_failure: once, only on the failed attempt that recorded the id. */
  async noteRefundFailure(args: { depositId: string; refundRef: string; failure: ProviderRefundFailure }) {
    this.maybeFail('noteRefundFailure')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (d) this.storeFailure(d, args.refundRef, args.failure)
  }

  private storeFailure(d: StoredDeposit, refundRef: string, failure: ProviderRefundFailure) {
    const attempt = [...this.attemptsOf(d.id)].find(([, ref]) => ref === refundRef)?.[0]
    if (attempt === undefined || this.statusOf(d.id, attempt) !== 'failed') return
    const key = `${d.id}:${attempt}`
    if (this.failureReasons.has(key)) return
    this.failureReasons.set(key, failure)
    if (failure === 'card_unavailable' && !this.cardUnavailable.has(d.id)) {
      this.cardUnavailable.add(d.id)
      this.touch(d)
    }
  }

  /** Mirrors 098 mark_booking_deposit_refunded_elsewhere: refund_failed (not late_payment) of this restaurant only. */
  async markRefundedElsewhere(args: MarkRefundedElsewhereArgs) {
    this.maybeFail('markRefundedElsewhere')
    await tick()
    const d = this.deposits.get(args.depositId)
    if (!d || d.restaurantId !== args.restaurantId || d.status !== 'refund_failed') return null
    if (d.refundReason === 'late_payment' && !this.handRefundReason(d)) return null
    d.status = 'refunded_elsewhere'
    this.event(d, 'refunded_elsewhere', 'user', args.actorUserId)
    return this.copy(d)
  }

  private handRefundReason(d: StoredDeposit) {
    return handRefundReasonOf({ ...d, cardUnavailable: this.cardUnavailable.has(d.id) })
  }

  async listHandRefunds(restaurantId: string): Promise<HandRefundDeposit[]> {
    await tick()
    return [...this.deposits.values()]
      .filter((d) => d.restaurantId === restaurantId && this.handRefundReason(d) !== null)
      .sort((a, b) => (a.paidAt ?? '').localeCompare(b.paidAt ?? ''))
      .flatMap((d) => {
        const b = this.bookings.get(d.bookingId)
        const reason = this.handRefundReason(d)
        if (!b || !reason) return []
        return [{
          depositId: d.id, bookingId: d.bookingId, bookingStatus: b.status, name: b.name, phone: b.phone, amount: { ...d.amount },
          bookingDate: b.bookingDate, bookingTime: b.bookingTime, paidAt: d.paidAt, reason,
        }]
      })
  }
}

export class FakeAccounts implements MerchantPaymentAccountReader {
  readonly rows = new Map<string, MerchantPaymentAccount>()

  set(account: Partial<MerchantPaymentAccount> & { restaurantId: string }): MerchantPaymentAccount {
    const row: MerchantPaymentAccount = {
      id: randomUUID(), providerCode: 'test', providerAccountId: 'acct_test_A', status: 'active', chargesEnabled: true, currency: 'HKD',
      restrictionReason: null, ...account,
    }
    this.rows.set(row.restaurantId, row)
    return row
  }

  async findForRestaurant(restaurantId: string) {
    return this.rows.get(restaurantId) ?? null
  }
}

/** processed_webhooks: first claim wins; release frees the key. */
export class FakeWebhookClaims implements WebhookClaimStore {
  readonly keys = new Set<string>()
  failNextClaim = false
  releases: string[] = []

  async claim(key: string) {
    await tick()
    if (this.failNextClaim) {
      this.failNextClaim = false
      return 'error' as const
    }
    if (this.keys.has(key)) return 'duplicate' as const
    this.keys.add(key)
    return 'new' as const
  }

  async release(key: string) {
    this.releases.push(key)
    this.keys.delete(key)
  }
}

export interface LogLine {
  level: string
  event: string
  data: Record<string, unknown>
}

export function memoryLog(): { log: PaymentLog; lines: LogLine[] } {
  const lines: LogLine[] = []
  return { lines, log: (level, event, data) => void lines.push({ level, event, data: data ?? {} }) }
}
