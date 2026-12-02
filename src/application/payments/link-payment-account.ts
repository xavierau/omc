/**
 * BOOK-016 (spec AC-1..AC-5; threat R71-R75): link a restaurant's EXISTING
 * provider account (Stripe Connect OAuth for Standard accounts) instead of
 * creating one.
 *
 * - start: admin only (the route). A fresh state is stored server side, bound
 *   to the admin and the restaurant from the session, then the browser goes
 *   to the provider's approve page (R71, R72).
 * - complete: the provider's redirect. The state is consumed first (single
 *   use) and must belong to the same admin and restaurant and be unexpired;
 *   otherwise nothing is traded or stored (R71). The one-time code is traded
 *   for the account id only (R74). The account is checked (R75: HKD, not held
 *   by another restaurant), stored on the restaurant's existing payment
 *   account row with the same status rules as a created account, and an audit
 *   row written (R73). Deposits, status refresh and deauthorization then work
 *   exactly as for a created account (payment-account.ts).
 *
 * The restaurant and user ids always come from the session (the routes);
 * nothing here reads a restaurant or account id from the query.
 */
import { accountUpdateFrom, type MerchantPaymentAccount } from '@/domain/entities/merchant-payment-account'
import { PaymentGatewayError, type PaymentGatewayPort } from '@/domain/ports/payment-gateway'
import type { PaymentLinkAudit, PaymentLinkStateStore } from '@/domain/ports/payment-link'
import { LINK_STATE_TTL_MS, hashLinkState, isLinkStateShape } from '@/domain/services/payment-link-state'
import { PAYMENTS_RETURN_PATH, type PaymentAccountDeps } from './payment-account'

export interface LinkPaymentAccountDeps extends PaymentAccountDeps {
  states: PaymentLinkStateStore
  audit: PaymentLinkAudit
  newState: () => string
}

/** Where the provider sends the admin back (must be registered with the provider exactly). */
export const LINK_RETURN_PATH = '/api/dashboard/settings/payments/link/return'

/** Spec "Explicitly not handled": deposits are charged in HKD; an account in another currency is refused. */
export const LINKED_ACCOUNT_CURRENCY = 'HKD'

export type StartPaymentLinkResult = { kind: 'redirect'; url: string } | { kind: 'already_active' } | { kind: 'unavailable' }

/** The landing marker on Settings → Booking (`?payments=<outcome>`); the UI maps each to its message. */
export type PaymentLinkOutcome =
  | 'linked'
  | 'link_cancelled'
  | 'link_failed'
  | 'link_expired'
  | 'link_currency'
  | 'link_taken'
  | 'link_active'

export interface CompletePaymentLinkInput {
  userId: string
  restaurantId: string
  /** The provider's redirect query, as given (attacker controllable). */
  state: string | null
  code: string | null
  error: string | null
}

function publicBase(raw: string): string | null {
  const base = raw.trim().replace(/\/+$/, '')
  return /^https?:\/\/[^\s/]+/.test(base) ? base : null
}

export function linkRedirectUrl(base: string): string {
  return `${base}${LINK_RETURN_PATH}`
}

export function linkLandingPath(outcome: PaymentLinkOutcome): string {
  return `${PAYMENTS_RETURN_PATH}?payments=${outcome}`
}

function gatewayOf(deps: LinkPaymentAccountDeps, restaurantId: string, code = deps.onboardingProvider): PaymentGatewayPort | null {
  try {
    return deps.registry.get(code)
  } catch (err) {
    deps.log('error', 'payment_link.gateway_unavailable', { restaurantId, provider: code, error: (err as Error).name })
    return null
  }
}

const isActive = (account: MerchantPaymentAccount | null) => account?.status === 'active' && account.chargesEnabled

export async function startPaymentLink(
  deps: LinkPaymentAccountDeps,
  input: { userId: string; restaurantId: string }
): Promise<StartPaymentLinkResult> {
  const { restaurantId, userId } = input
  const base = publicBase(deps.appBaseUrl)
  if (!base) {
    deps.log('error', 'payment_link.app_url_missing', { restaurantId })
    return { kind: 'unavailable' }
  }
  const gateway = gatewayOf(deps, restaurantId)
  if (!gateway) return { kind: 'unavailable' }
  try {
    if (isActive(await deps.accounts.findForRestaurantByProvider(restaurantId, gateway.code))) return { kind: 'already_active' }
    const state = deps.newState()
    const now = deps.now()
    await deps.states.create({
      stateHash: hashLinkState(state), userId, restaurantId, providerCode: gateway.code,
      createdAt: now, expiresAt: new Date(now.getTime() + LINK_STATE_TTL_MS),
    })
    const { url } = await gateway.linkAuthorizationUrl({ state, redirectUrl: linkRedirectUrl(base) })
    deps.log('info', 'payment_link.started', { restaurantId, userId, provider: gateway.code })
    return { kind: 'redirect', url }
  } catch (err) {
    deps.log('error', 'payment_link.start_failed', { restaurantId, provider: gateway.code, error: (err as Error).message })
    return { kind: 'unavailable' }
  }
}

/** The provider's error code, if it is one (never its description). */
const providerErrorCode = (error: string | null) => (error && /^[a-z_]{1,40}$/.test(error) ? error : 'other')

/**
 * Disconnect a just-linked account we did not keep, unless a live row (any restaurant's, not disconnected)
 * holds it: never cut a restaurant off. A failure is logged; the outcome stands.
 */
async function revokeUnheld(deps: LinkPaymentAccountDeps, gateway: PaymentGatewayPort, accountRef: string, restaurantId: string) {
  try {
    const holder = await deps.accounts.findByProviderAccount(gateway.code, accountRef)
    if (holder && holder.status !== 'disabled') return
    await gateway.revokeLink({ accountRef })
    deps.log('info', 'payment_link.revoked', { restaurantId, provider: gateway.code })
  } catch (err) {
    deps.log('warn', 'payment_link.revoke_failed', { restaurantId, provider: gateway.code, error: (err as Error).message })
  }
}

/** The row now holding the linked account: the stored row if it already holds it, else a new or replaced one. */
async function storeLinked(
  deps: LinkPaymentAccountDeps,
  gateway: PaymentGatewayPort,
  restaurantId: string,
  existing: MerchantPaymentAccount | null,
  accountRef: string
): Promise<MerchantPaymentAccount | null> {
  if (existing?.providerAccountId === accountRef && existing.status !== 'disabled') return existing
  const row = existing
    ? await deps.accounts.replaceUnlessActive({ restaurantId, accountId: existing.id, providerAccountId: accountRef })
    : await deps.accounts.link({ restaurantId, providerCode: gateway.code, providerAccountId: accountRef })
  if (row?.providerAccountId !== accountRef) return null
  // The replaced (unfinished, restricted or disconnected) account stays at the provider; logged for clean-up.
  if (existing?.providerAccountId && existing.providerAccountId !== accountRef) {
    deps.log('info', 'payment_link.replaced', { restaurantId, accountId: row.id, previousProviderAccountId: existing.providerAccountId, previousStatus: existing.status })
  }
  return row
}

/** After the trade: check the account (R75), store it, read its status, audit (R73). Never throws a refusal. */
async function keepLinked(
  deps: LinkPaymentAccountDeps,
  gateway: PaymentGatewayPort,
  input: CompletePaymentLinkInput,
  existing: MerchantPaymentAccount | null,
  accountRef: string
): Promise<CompletePaymentLinkResult> {
  const { userId, restaurantId } = input
  // R75: one restaurant per provider account (threat A4, migration 097).
  const holder = await deps.accounts.findByProviderAccount(gateway.code, accountRef)
  if (holder && holder.restaurantId !== restaurantId) {
    deps.log('warn', 'payment_link.account_taken', { restaurantId, provider: gateway.code })
    return { outcome: 'link_taken' }
  }
  const status = await gateway.getAccountStatus(accountRef)
  // R75: checked before storing. Anything but HKD, unknown included (a currency set later is never re-checked), is refused.
  if (status.currency !== LINKED_ACCOUNT_CURRENCY) {
    deps.log('warn', 'payment_link.currency_refused', { restaurantId, provider: gateway.code, currency: status.currency })
    return { outcome: 'link_currency' }
  }
  const row = await storeLinked(deps, gateway, restaurantId, existing, accountRef)
  const account = row
    ? await deps.accounts.applyStatus({ accountId: row.id, providerAccountId: accountRef, update: accountUpdateFrom(status), at: deps.now() })
    : null
  if (!account) {
    deps.log('warn', 'payment_link.store_raced', { restaurantId, provider: gateway.code })
    return { outcome: 'link_failed' }
  }
  // R73: who linked which account, when. The link stands if the audit write fails; the failure is logged.
  try {
    await deps.audit.record({ userId, restaurantId, accountId: account.id, providerCode: gateway.code, providerAccountId: accountRef, at: deps.now() })
  } catch (err) {
    deps.log('error', 'payment_link.audit_failed', { restaurantId, accountId: account.id, error: (err as Error).message })
  }
  deps.log('info', 'payment_link.linked', { restaurantId, userId, accountId: account.id, status: account.status })
  return { outcome: 'linked', account }
}

export type CompletePaymentLinkResult = { outcome: PaymentLinkOutcome; account?: MerchantPaymentAccount }

export async function completePaymentLink(deps: LinkPaymentAccountDeps, input: CompletePaymentLinkInput): Promise<CompletePaymentLinkResult> {
  const { userId, restaurantId } = input
  const now = deps.now()

  // R71: the state first. Unknown, reused, expired or someone else's → refused, nothing traded or stored.
  if (!isLinkStateShape(input.state)) {
    deps.log('warn', 'payment_link.state_refused', { restaurantId, userId, reason: 'missing' })
    return { outcome: 'link_expired' }
  }
  const bound = await deps.states.consume(hashLinkState(input.state), now)
  const reason = !bound
    ? 'unknown_or_used'
    : bound.userId !== userId || bound.restaurantId !== restaurantId
      ? 'other_session'
      : bound.expiresAt.getTime() <= now.getTime()
        ? 'expired'
        : null
  if (!bound || reason) {
    deps.log('warn', 'payment_link.state_refused', { restaurantId, userId, reason })
    return { outcome: 'link_expired' }
  }

  // AC-3: cancelled or failed at the provider → nothing stored.
  if (input.error || !input.code) {
    deps.log('info', 'payment_link.not_approved', { restaurantId, provider: bound.providerCode, error: providerErrorCode(input.error) })
    return { outcome: input.error === 'access_denied' ? 'link_cancelled' : 'link_failed' }
  }

  const gateway = gatewayOf(deps, restaurantId, bound.providerCode)
  if (!gateway) return { outcome: 'link_failed' }
  let traded: string | null = null
  try {
    const existing = await deps.accounts.findForRestaurantByProvider(restaurantId, gateway.code)
    // Spec Out: never switch an active restaurant's account; the code is not traded.
    if (isActive(existing)) return { outcome: 'link_active' }
    traded = (await gateway.completeLink({ code: input.code })).accountRef
    const result = await keepLinked(deps, gateway, input, existing, traded)
    // Every traded account we did not keep is disconnected again (unless a live row holds it).
    if (result.outcome !== 'linked') await revokeUnheld(deps, gateway, traded, restaurantId)
    return result
  } catch (err) {
    const code = err instanceof PaymentGatewayError ? err.code : 'error'
    deps.log('error', 'payment_link.complete_failed', { restaurantId, provider: gateway.code, code, error: (err as Error).message })
    if (traded) await revokeUnheld(deps, gateway, traded, restaurantId)
    return { outcome: 'link_failed' }
  }
}
