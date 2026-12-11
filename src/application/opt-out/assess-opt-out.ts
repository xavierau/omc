/**
 * WAQ-017: should this unmatched free-text message opt the diner out of
 * marketing (or ask them to confirm)?
 *
 * Only a member whose latest marketing consent is not already opted_out is
 * asked about; everyone else keeps today's flow with no model call for this
 * check. Every lookup or classifier failure falls open to 'none'. Memoized:
 * the opt-in prompt guard and the dispatcher share one assessment. Logs carry
 * the message id, never the text or the phone (R8).
 */
import { truncateForClassifier } from '@/domain/services/booking-intent'
import { decideOptOut, type OptOutRoute } from '@/domain/services/opt-out-decision'
import type { IntentClassifierPort } from '@/domain/ports/intent-classifier'

export interface OptOutMember {
  id: string
  preferredLanguage: string | null
}

export interface MarketingConsentState {
  status: 'opted_in' | 'opted_out' | 'pending'
  grade: string
}

export type OptOutLogFn = (level: 'info' | 'warn', event: string, data: Record<string, unknown>) => void

export interface AssessOptOutDeps {
  findMember(restaurantId: string, phone: string): Promise<OptOutMember | null>
  latestMarketingConsent(restaurantId: string, phone: string): Promise<MarketingConsentState | null>
  classifier: IntentClassifierPort
  log: OptOutLogFn
}

export interface OptOutMessage {
  restaurantId: string
  phone: string
  messageId: string
  messageType: string
  text: string
}

export interface OptOutAssessment {
  route: OptOutRoute
  member: OptOutMember | null
}

interface Prospect {
  member: OptOutMember
  consent: MarketingConsentState | null
}

const NONE: OptOutAssessment = { route: 'none', member: null }

export class OptOutAssessor {
  private prospect: Promise<Prospect | null> | null = null
  private assessment: Promise<OptOutAssessment> | null = null

  constructor(
    private readonly deps: AssessOptOutDeps,
    private readonly message: OptOutMessage
  ) {}

  assess(): Promise<OptOutAssessment> {
    this.assessment ??= this.runAssessment()
    return this.assessment
  }

  /**
   * True when this message is an opt-out request that the WONB-007 opt-in
   * prompt could otherwise answer. A member with strong opted-in consent never
   * gets that prompt, so no early classification is spent on them.
   */
  async preemptsOptinPrompt(): Promise<boolean> {
    const prospect = await this.loadProspect()
    if (!prospect || isStrongOptIn(prospect.consent)) return false
    return (await this.assess()).route !== 'none'
  }

  private async runAssessment(): Promise<OptOutAssessment> {
    const prospect = await this.loadProspect()
    if (!prospect) return NONE
    const result = await this.deps.classifier.classify(truncateForClassifier(this.message.text))
    const route = decideOptOut(result)
    const answer = result.optOut
    this.deps.log('info', 'opt_out.assessed', {
      messageId: this.message.messageId,
      route,
      confidence: answer?.ok ? answer.confidence : null,
    })
    return route === 'none' ? NONE : { route, member: prospect.member }
  }

  private loadProspect(): Promise<Prospect | null> {
    this.prospect ??= this.findProspect()
    return this.prospect
  }

  private async findProspect(): Promise<Prospect | null> {
    const { restaurantId, phone, messageType, text, messageId } = this.message
    if (messageType !== 'text' || text.trim() === '') return null
    try {
      const member = await this.deps.findMember(restaurantId, phone)
      if (!member) return null
      const consent = await this.deps.latestMarketingConsent(restaurantId, phone)
      return consent?.status === 'opted_out' ? null : { member, consent }
    } catch (err) {
      this.deps.log('warn', 'opt_out.lookup_failed', { messageId, errorClass: (err as Error)?.name ?? 'unknown' })
      return null
    }
  }
}

function isStrongOptIn(consent: MarketingConsentState | null): boolean {
  return consent?.status === 'opted_in' && consent.grade === 'strong'
}
