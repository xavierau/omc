// WONB-004: per-row fan-out for the import wizard orchestrator. Pulled out
// of the orchestrator file to honour the file-LoC + 1-responsibility-per-file
// rules. B5: each row is wrapped in try/catch so a thrown row error never
// aborts the whole batch — surviving rows still commit and the orchestrator
// patches the batch counts with what it actually inserted.

import { importOneContactRow, type ImportRowOutcome } from './import-contacts-batch-row'
import type { ImportContactsBatchInput, ImportRowReject } from './import-contacts-batch'
import type { PreflightAcceptedRow } from './import-contacts-batch-validation'
import type { ConsentGrade } from '@/domain/value-objects/consent-status'

export interface FanOutArgs {
  input: ImportContactsBatchInput
  batchId: string
  grade: ConsentGrade
  rows: PreflightAcceptedRow[]
  // WAQ-019: phones whose latest marketing consent is opted_out; skipped before any per-row work.
  optedOut: Set<string>
}

export interface RowTagPairing {
  memberId: string
  tagNames: string[]
}

export interface FanOutResult {
  inserted: number
  membersCreated: number
  gradeBuckets: ConsentGrade[]
  rejected: ImportRowReject[]
  // WAQ-019: rows skipped because their latest marketing consent is opted_out (never re-granted).
  optedOutPhones: string[]
  // TAG-001: resolved member id per committed row (created AND merged); null
  // for consent-only rows. Nulls are filtered by the orchestrator before tagging.
  memberIds: Array<string | null>
  // TAG-001 B2: accepted rows that BOTH resolved a member and carried CSV tags.
  // Per-row tag sets differ, so this pairing cannot be derived from memberIds.
  taggedRows: RowTagPairing[]
}

export async function fanOutRows(args: FanOutArgs): Promise<FanOutResult> {
  const meta = buildRowMeta(args.input, args.batchId)
  const out: FanOutResult = {
    inserted: 0, membersCreated: 0, gradeBuckets: [], rejected: [], optedOutPhones: [], memberIds: [],
    taggedRows: [],
  }
  for (const row of args.rows) {
    if (args.optedOut.has(row.phoneE164)) {
      out.optedOutPhones.push(row.phoneE164)
      continue
    }
    await runOneRow({ input: args.input, grade: args.grade, meta, row, out })
  }
  return out
}

function buildRowMeta(input: ImportContactsBatchInput, batchId: string) {
  return {
    source: input.metadata.source,
    consentChannel: input.metadata.consentChannel,
    consentTextShown: input.metadata.consentTextShown,
    proofUrl: input.metadata.proofUrl,
    importBatchId: batchId,
    capturedAt: input.metadata.dateRangeEnd,
  }
}

interface RunOneRowArgs {
  input: ImportContactsBatchInput
  grade: ConsentGrade
  meta: ReturnType<typeof buildRowMeta>
  row: PreflightAcceptedRow
  out: FanOutResult
}

async function runOneRow(args: RunOneRowArgs): Promise<void> {
  const { input, grade, meta, row, out } = args
  try {
    const outcome = await importOneContactRow({
      restaurantId: input.restaurantId,
      mergeExistingMembers: input.mergeExistingMembers,
      grade,
      meta,
      row: { phoneE164: row.phoneE164, name: row.name, preferredLanguage: row.preferredLanguage },
    })
    if (outcome.ok) accumulateOk(out, outcome, row)
    else if ('optedOut' in outcome) out.optedOutPhones.push(outcome.phoneE164)
    else out.rejected.push(outcome.reject)
  } catch (err) {
    out.rejected.push({
      phoneE164: row.phoneE164,
      reason: 'duplicate_active',
      message: err instanceof Error ? err.message : String(err),
    })
  }
}

function accumulateOk(
  out: FanOutResult,
  outcome: Extract<ImportRowOutcome, { ok: true }>,
  row: PreflightAcceptedRow
): void {
  out.inserted++
  if (outcome.created) out.membersCreated++
  out.gradeBuckets.push(outcome.gradeBucket)
  out.memberIds.push(outcome.memberId)
  if (outcome.memberId && row.tags.length > 0) {
    out.taggedRows.push({ memberId: outcome.memberId, tagNames: row.tags })
  }
}
