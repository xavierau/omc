/**
 * WAQ-017: one classification and one classification row per inbound message.
 *
 * The opt-out check and the booking router share this object as their
 * classifier and their store: the first `classify` call fetches, later ones
 * reuse the same answer (one Decisions call per message, never two), and the
 * first `record` writes the row, later ones get its result. The row always
 * carries the opt-out answer, and an opt-out route replaces the booking
 * router's outcome (`opt_out` / `opt_out_asked`).
 */
import type { ClassifyResult, IntentClassifierPort } from '@/domain/ports/intent-classifier'
import type {
  ClassificationOutcome,
  InboundClassificationRow,
  InboundClassificationStore,
  RecordClassificationResult,
} from '@/domain/ports/inbound-classification'

export class ClassificationSession implements IntentClassifierPort, InboundClassificationStore {
  private pending: Promise<ClassifyResult> | null = null
  private result: ClassifyResult | null = null
  private recording: Promise<RecordClassificationResult> | null = null
  private outcomeOverride: ClassificationOutcome | null = null

  constructor(
    private readonly classifier: IntentClassifierPort,
    private readonly store: InboundClassificationStore
  ) {}

  classify(text: string): Promise<ClassifyResult> {
    this.pending ??= this.classifier.classify(text).then((r) => (this.result = r))
    return this.pending
  }

  /** The row records this outcome instead of the caller's (null = keep it). */
  overrideOutcome(outcome: ClassificationOutcome | null): void {
    this.outcomeOverride = outcome
  }

  record(row: InboundClassificationRow): Promise<RecordClassificationResult> {
    this.recording ??= this.store.record(this.withOptOut(row))
    return this.recording
  }

  /**
   * Writes the row when the message was classified and nobody recorded it yet;
   * null = never classified, or the classifier threw (fail open, no row).
   */
  async recordIfClassified(restaurantId: string, messageId: string): Promise<RecordClassificationResult | null> {
    if (!this.pending) return null
    if (this.recording) return this.recording
    const result = await this.pending.catch(() => null)
    if (!result) return null
    return this.record({
      restaurantId,
      messageId,
      label: result.ok ? result.label : null,
      confidence: result.ok ? result.confidence : null,
      outcome: result.ok ? 'fallback' : 'error',
    })
  }

  /** No opt-out answer → the opt-out fields stay undefined, so the row does not send the migration-116 columns. */
  private withOptOut(row: InboundClassificationRow): InboundClassificationRow {
    const answer = this.result?.optOut
    const outcome = this.outcomeOverride ?? row.outcome
    if (!answer?.ok) return { ...row, outcome }
    return { ...row, outcome, optOutLabel: answer.label, optOutConfidence: answer.confidence }
  }
}
