import { randomUUID } from 'crypto'
import {
  findActiveConsent,
  insertConsentRecord,
  upgradeToOptedIn,
} from '@/infrastructure/supabase/repositories/consent-record-repository'
import {
  findMemberStatus,
  reactivateMember,
} from '@/infrastructure/supabase/repositories/member-repository'
import { getRestaurantName } from '@/infrastructure/supabase/repositories/restaurant-repository'
import { ConsentRecord } from '@/domain/entities/consent-record'
import { ConsentImportError } from '@/domain/repositories/consent-record-repository'
import type { ConsentStatus } from '@/domain/value-objects/consent-status'

/** consent_records.source for a START / 訂閱 / 重新訂閱 keyword grant. */
export const START_KEYWORD_CONSENT_SOURCE = 'whatsapp_start_keyword'

export type ResubscribeOutcome = 'resubscribed' | 'already_active'

export interface ResubscribeInput {
  restaurantId: string
  memberId: string
  phoneE164: string
  /** consent_records.source for a newly granted row. */
  source: string
  /** The inbound wamid that carried the diner's request. */
  sourceReference: string | null
}

/**
 * WAQ-015: the diner's own keyword turns marketing back on after STOP —
 * marketing consent opted_in + members.status 'active'. Idempotent: a repeat
 * (double send / Meta retry) writes nothing and reports `already_active`.
 * Consent is written before the status flip, so a crash in between is
 * repaired by the retry. Unexpected errors propagate (webhook 500 → retry).
 */
export async function resubscribeMarketing(
  input: ResubscribeInput
): Promise<ResubscribeOutcome> {
  const scope = { restaurantId: input.restaurantId, phoneE164: input.phoneE164 }
  const [status, consent] = await Promise.all([
    findMemberStatus(input.restaurantId, input.memberId),
    findActiveConsent({ ...scope, category: 'marketing' }),
  ])
  const consentStatus = consent?.snapshot.status ?? null
  if (status === 'active' && consentStatus === 'opted_in') return 'already_active'

  await ensureMarketingOptedIn(input, consentStatus)
  if (status === 'unsubscribed') {
    await reactivateMember(input.restaurantId, input.memberId)
  }
  return 'resubscribed'
}

async function ensureMarketingOptedIn(
  input: ResubscribeInput,
  current: ConsentStatus | null
): Promise<void> {
  if (current === 'opted_in') return
  if (current === 'pending') {
    // The keyword is the explicit YES the pending prompt was waiting for.
    await upgradeToOptedIn({
      restaurantId: input.restaurantId,
      phoneE164: input.phoneE164,
      category: 'marketing',
    })
    return
  }
  await grantMarketing(input)
}

// Same shape as the JOIN grant (join-consent.ts): strong, wamid-sourced,
// business name captured at consent time.
async function grantMarketing(input: ResubscribeInput): Promise<void> {
  const businessName = await getRestaurantName(input.restaurantId).catch(() => null)
  const record = ConsentRecord.grant({
    id: randomUUID(),
    restaurantId: input.restaurantId,
    memberId: input.memberId,
    phoneE164: input.phoneE164,
    category: 'marketing',
    source: input.source,
    sourceReference: input.sourceReference,
    businessNameShown: businessName,
    grade: 'strong',
  })
  try {
    await insertConsentRecord(record)
  } catch (err) {
    // A concurrent delivery of the same keyword already granted it.
    if (err instanceof ConsentImportError && err.reason === 'duplicate_active') return
    throw err
  }
}
