/**
 * WAQ-017: composition root for the opt-out check. The classifier is the
 * message's shared ClassificationSession, so the booking router and this
 * check spend one Decisions call between them.
 */
import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import { findLatestConsentByCategory } from '@/infrastructure/supabase/repositories/consent-record-repository'
import type { IntentClassifierPort } from '@/domain/ports/intent-classifier'
import type { AssessOptOutDeps, MarketingConsentState, OptOutLogFn } from './assess-opt-out'

async function latestMarketingConsent(restaurantId: string, phoneE164: string): Promise<MarketingConsentState | null> {
  const record = await findLatestConsentByCategory({ restaurantId, phoneE164, category: 'marketing' })
  if (!record) return null
  return { status: record.snapshot.status, grade: record.snapshot.consentGrade }
}

export function optOutDeps(classifier: IntentClassifierPort, log: OptOutLogFn): AssessOptOutDeps {
  return { findMember: findMemberByPhone, latestMarketingConsent, classifier, log }
}
