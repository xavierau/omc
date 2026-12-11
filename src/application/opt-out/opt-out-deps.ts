/**
 * WAQ-017: composition root for the opt-out check. The classifier is the
 * message's shared ClassificationSession, so the booking router and this
 * check spend one Decisions call between them. The AI switch is the booking
 * config's `aiRoutingEnabled`, read through the same getter the router uses.
 */
import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import { findLatestConsentByCategory } from '@/infrastructure/supabase/repositories/consent-record-repository'
import { findInboundClassificationOutcome } from '@/infrastructure/supabase/repositories/inbound-classification-repository'
import type { IntentClassifierPort } from '@/domain/ports/intent-classifier'
import type { BookingConfig } from '@/domain/value-objects/booking-config'
import type { AssessOptOutDeps, MarketingConsentState, OptOutLogFn } from './assess-opt-out'

async function latestMarketingConsent(restaurantId: string, phoneE164: string): Promise<MarketingConsentState | null> {
  const record = await findLatestConsentByCategory({ restaurantId, phoneE164, category: 'marketing' })
  if (!record) return null
  return { status: record.snapshot.status, grade: record.snapshot.consentGrade }
}

type GetBookingConfig = (restaurantId: string) => Promise<BookingConfig>

export function optOutDeps(classifier: IntentClassifierPort, getConfig: GetBookingConfig, log: OptOutLogFn): AssessOptOutDeps {
  return {
    findMember: findMemberByPhone,
    latestMarketingConsent,
    aiRoutingEnabled: async (restaurantId) => (await getConfig(restaurantId)).aiRoutingEnabled,
    earlierOutcome: findInboundClassificationOutcome,
    classifier,
    log,
  }
}
