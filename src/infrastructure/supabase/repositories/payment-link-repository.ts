/**
 * BOOK-016 (threat R71, R73): the link-attempt state (`payment_link_states`,
 * migration 100) and the link audit row (`admin_audit_logs`, migration 012).
 * Service role only. The state is stored and looked up by its SHA-256; the
 * consume is one conditional UPDATE, so a state is used at most once even
 * under concurrent returns.
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { isPaymentProviderCode } from '@/domain/ports/payment-gateway'
import type { PaymentLinkAudit, PaymentLinkState, PaymentLinkStateStore } from '@/domain/ports/payment-link'

/** The columns read back (the schema-contract test reads this literal). */
export const LINK_STATE_COLUMNS = 'user_id, restaurant_id, provider_code, expires_at'

/** Expired attempts are swept on each new start, a day after they lapse. */
const SWEEP_AFTER_MS = 24 * 60 * 60_000

interface LinkStateRow {
  user_id: string
  restaurant_id: string
  provider_code: string
  expires_at: string
}

async function create(input: PaymentLinkState & { stateHash: string; createdAt: Date }): Promise<void> {
  const supabase = createServerSupabaseClient()
  const sweep = await supabase
    .from('payment_link_states')
    .delete()
    .lt('expires_at', new Date(input.createdAt.getTime() - SWEEP_AFTER_MS).toISOString())
  if (sweep.error) console.warn('[Payments] payment_link_states sweep failed:', sweep.error.message)
  const { error } = await supabase.from('payment_link_states').insert({
    state_hash: input.stateHash,
    user_id: input.userId,
    restaurant_id: input.restaurantId,
    provider_code: input.providerCode,
    expires_at: input.expiresAt.toISOString(),
    created_at: input.createdAt.toISOString(),
  })
  if (error) throw new Error(`createPaymentLinkState: ${error.message}`)
}

async function consume(stateHash: string, at: Date): Promise<PaymentLinkState | null> {
  const { data, error } = await createServerSupabaseClient()
    .from('payment_link_states')
    .update({ used_at: at.toISOString() })
    .eq('state_hash', stateHash)
    .is('used_at', null)
    .select(LINK_STATE_COLUMNS)
    .maybeSingle()
  if (error) throw new Error(`consumePaymentLinkState: ${error.message}`)
  const row = data as LinkStateRow | null
  if (!row || !isPaymentProviderCode(row.provider_code)) return null
  return { userId: row.user_id, restaurantId: row.restaurant_id, providerCode: row.provider_code, expiresAt: new Date(row.expires_at) }
}

export const paymentLinkStateStore: PaymentLinkStateStore = { create, consume }

/** R73: one admin_audit_logs row per completed link; awaited, so a failure reaches the caller's log. */
export const paymentLinkAudit: PaymentLinkAudit = {
  async record(entry) {
    // The JSONB payload (keys are not columns): no secret, only the provider account id (R74).
    const details = { restaurant_id: entry.restaurantId, provider_code: entry.providerCode, provider_account_id: entry.providerAccountId }
    const { error } = await createServerSupabaseClient().from('admin_audit_logs').insert({
      user_id: entry.userId,
      action: 'payment_account.linked',
      resource_type: 'merchant_payment_account',
      resource_id: entry.accountId,
      details,
      created_at: entry.at.toISOString(),
    })
    if (error) throw new Error(`recordPaymentLinkAudit: ${error.message}`)
  },
}
