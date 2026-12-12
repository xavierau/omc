// WAQ-019 (#292): the contact import never re-grants marketing consent over a STOP.
// A row whose LATEST marketing consent is opted_out is skipped before any per-row
// work (no member create/merge, no consent row, no consent_imported event) and is
// reported in its own `optedOutPhones` bucket, never in `rejected`.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/application/import-contacts-batch-row', () => ({
  importOneContactRow: vi.fn(),
}))
vi.mock('@/infrastructure/supabase/repositories/import-batch-repository', () => ({
  insertImportBatch: vi.fn(),
  updateImportBatchCounts: vi.fn(),
}))
vi.mock('@/infrastructure/supabase/repositories/marketing-opt-out-lookup', () => ({
  findOptedOutMarketingPhones: vi.fn(),
}))

import { importOneContactRow } from '@/application/import-contacts-batch-row'
import { insertImportBatch, updateImportBatchCounts } from '@/infrastructure/supabase/repositories/import-batch-repository'
import { findOptedOutMarketingPhones } from '@/infrastructure/supabase/repositories/marketing-opt-out-lookup'
import { importContactsBatch, type ImportContactsBatchInput } from '../import-contacts-batch'

const STOPPED = '+85291110001'
const NEW_DINER = '+85291110002'
const RE_OPTED_IN = '+85291110003'

function input(): ImportContactsBatchInput {
  return {
    restaurantId: 'rest-1',
    createdBy: 'auth-user-1',
    metadata: {
      source: 'paper-list-2026-Q1',
      dateRangeStart: new Date('2025-11-01T00:00:00.000Z'),
      dateRangeEnd: new Date('2026-01-31T00:00:00.000Z'),
      consentTextShown: 'I agree to receive marketing messages from Demo Cafe.',
      consentChannel: 'generic',
      proofUrl: null,
    },
    rows: [
      { phoneE164: STOPPED, name: 'Chan Tai Man 陳大文' },
      { phoneE164: NEW_DINER, name: 'José Müller' },
      { phoneE164: RE_OPTED_IN, name: null },
    ],
    mergeExistingMembers: true,
    tagIds: [],
    now: new Date('2026-05-04T12:00:00.000Z'),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(findOptedOutMarketingPhones).mockResolvedValue(new Set([STOPPED]))
  vi.mocked(importOneContactRow).mockImplementation(async ({ row }) =>
    row.phoneE164 === RE_OPTED_IN
      ? { ok: false, reject: { phoneE164: RE_OPTED_IN, reason: 'duplicate_active' } }
      : { ok: true, gradeBucket: 'medium', created: true, memberId: `mem-${row.phoneE164}` }
  )
})

describe('WAQ-019: import skips phones whose latest marketing consent is opted_out', () => {
  it('looks the accepted phones up once, for this restaurant, before any write', async () => {
    const calls: string[] = []
    vi.mocked(findOptedOutMarketingPhones).mockImplementation(async () => {
      calls.push('lookup')
      return new Set([STOPPED])
    })
    vi.mocked(insertImportBatch).mockImplementation(async () => { calls.push('insertImportBatch') })

    await importContactsBatch(input())

    expect(findOptedOutMarketingPhones).toHaveBeenCalledTimes(1)
    expect(findOptedOutMarketingPhones).toHaveBeenCalledWith('rest-1', [STOPPED, NEW_DINER, RE_OPTED_IN])
    expect(calls.slice(0, 2)).toEqual(['lookup', 'insertImportBatch'])
  })

  it('an opted-out row never reaches the per-row writer and lands in its own bucket', async () => {
    const result = await importContactsBatch(input())

    const rowPhones = vi.mocked(importOneContactRow).mock.calls.map(([arg]) => arg.row.phoneE164)
    expect(rowPhones).toEqual([NEW_DINER, RE_OPTED_IN])
    expect(result.optedOutPhones).toEqual([STOPPED])
    expect(result.inserted).toBe(1)
    expect(result.rejected).toEqual([{ phoneE164: RE_OPTED_IN, reason: 'duplicate_active' }])
    expect(updateImportBatchCounts).toHaveBeenCalledWith(expect.any(String), {
      rowCount: 1,
      gradeBreakdown: { strong: 0, medium: 1, weak: 0, none: 0 },
    })
  })

  it('a phone that re-opted in via START (lookup does not return it) is treated as active consent, not opted out', async () => {
    const result = await importContactsBatch(input())

    expect(result.optedOutPhones).not.toContain(RE_OPTED_IN)
    expect(result.rejected.map((r) => r.phoneE164)).toContain(RE_OPTED_IN)
  })

  it('importing the same file twice gives identical counts (idempotent skip)', async () => {
    const first = await importContactsBatch(input())
    const second = await importContactsBatch(input())

    const counts = (r: typeof first) => ({
      inserted: r.inserted, optedOut: r.optedOutPhones, rejected: r.rejected, breakdown: r.gradeBreakdown,
    })
    expect(counts(second)).toEqual(counts(first))
    const stoppedCalls = vi.mocked(importOneContactRow).mock.calls.filter(([a]) => a.row.phoneE164 === STOPPED)
    expect(stoppedCalls).toEqual([])
  })

  it('a STOP that lands between the lookup and the insert (the DB guard refuses it) is counted as opted out', async () => {
    vi.mocked(findOptedOutMarketingPhones).mockResolvedValue(new Set())
    vi.mocked(importOneContactRow).mockImplementation(async ({ row }) =>
      row.phoneE164 === STOPPED
        ? { ok: false, optedOut: true, phoneE164: STOPPED }
        : { ok: true, gradeBucket: 'medium', created: true, memberId: `mem-${row.phoneE164}` }
    )

    const result = await importContactsBatch(input())

    expect(result.optedOutPhones).toEqual([STOPPED])
    expect(result.rejected).toEqual([])
    expect(result.inserted).toBe(2)
  })

  it('a failed opt-out lookup fails the import closed: no batch row, no per-row writes', async () => {
    vi.mocked(findOptedOutMarketingPhones).mockRejectedValue(new Error('findOptedOutMarketingPhones: db down'))

    await expect(importContactsBatch(input())).rejects.toThrow('db down')
    expect(insertImportBatch).not.toHaveBeenCalled()
    expect(importOneContactRow).not.toHaveBeenCalled()
  })
})
