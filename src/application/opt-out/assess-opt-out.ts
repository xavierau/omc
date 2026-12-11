/**
 * WAQ-017: should this unmatched free-text message opt the diner out of
 * marketing (or ask them to confirm)?
 *
 * Only a member whose latest marketing consent is not already opted_out is
 * asked about, and only when the restaurant has AI routing on (review F3);
 * everyone else keeps today's flow with no model call for this check. Every
 * lookup or classifier failure, thrown or returned, falls open to 'none'.
 * Memoized: the opt-in prompt guard and the dispatcher share one assessment.
 * Logs carry the message id, never the text or the phone (R8).
 */
import { truncateForClassifier } from '@/domain/services/booking-intent'
import { decideOptOut, type OptOutRoute } from '@/domain/services/opt-out-decision'
import type { IntentClassifierPort } from '@/domain/ports/intent-classifier'
import type { ClassificationOutcome } from '@/domain/ports/inbound-classification'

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
  /** The restaurant's AI routing switch (BOOK-012 `aiRoutingEnabled`); off = no model call. */
  aiRoutingEnabled(restaurantId: string): Promise<boolean>
  /** The outcome already recorded for this wamid (null = none or unreadable). */
  earlierOutcome(restaurantId: string, messageId: string): Promise<ClassificationOutcome | null>
  classifier: IntentClassifierPort
  log: OptOutLogFn
}

export type OptOutOutcome = Extract<ClassificationOutcome, 'opt_out' | 'opt_out_asked'>

/** Review F1: the row outcomes of a message that already got an opt-out reply. */
export function isOptOutOutcome(outcome: ClassificationOutcome | null | undefined): outcome is OptOutOutcome {
  return outcome === 'opt_out' || outcome === 'opt_out_asked'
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
  private optedOut = false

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

  /**
   * Review F1: a member who is opted out now is never classified, so a webhook
   * retry of the message that opted them out has no fresh row to collide
   * with. For that member only, read the outcome stored for this wamid.
   */
  async earlierOptOutOutcome(): Promise<OptOutOutcome | null> {
    await this.loadProspect()
    if (!this.optedOut) return null
    const { restaurantId, messageId } = this.message
    const outcome = await this.deps.earlierOutcome(restaurantId, messageId).catch(() => null)
    return isOptOutOutcome(outcome) ? outcome : null
  }

  private async runAssessment(): Promise<OptOutAssessment> {
    const prospect = await this.loadProspect()
    if (!prospect) return NONE
    try {
      if (!(await this.deps.aiRoutingEnabled(this.message.restaurantId))) return NONE
      const result = await this.deps.classifier.classify(truncateForClassifier(this.message.text))
      const route = decideOptOut(result)
      const answer = result.optOut
      this.deps.log('info', 'opt_out.assessed', {
        messageId: this.message.messageId,
        route,
        confidence: answer?.ok ? answer.confidence : null,
      })
      return route === 'none' ? NONE : { route, member: prospect.member }
    } catch (err) {
      this.deps.log('warn', 'opt_out.classify_failed', { messageId: this.message.messageId, errorClass: (err as Error)?.name ?? 'unknown' })
      return NONE
    }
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
      this.optedOut = consent?.status === 'opted_out'
      return this.optedOut ? null : { member, consent }
    } catch (err) {
      this.deps.log('warn', 'opt_out.lookup_failed', { messageId, errorClass: (err as Error)?.name ?? 'unknown' })
      return null
    }
  }
}

function isStrongOptIn(consent: MarketingConsentState | null): boolean {
  return consent?.status === 'opted_in' && consent.grade === 'strong'
}
