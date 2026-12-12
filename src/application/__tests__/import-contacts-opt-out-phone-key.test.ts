// WAQ-019 r1 (code-review #299 finding 1): the opted-out lookup, the consent insert and
// the member lookup must all see ONE canonical E.164 key. A STOP stored under
// '+85291110001' must block that diner in any format PhoneNumber.create accepts, in
// the preview AND the commit; a formatting variant must never re-grant consent.
// The lookup mock behaves like the RPC: exact text match against the stored phones.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/supabase/client', () => ({ createServerSupabaseClient: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/marketing-opt-out-lookup', () => ({
  findOptedOutMarketingPhones: vi.fn(),
}))
vi.mock('@/infrastructure/supabase/repositories/import-preview-lookups', () => ({
  findExistingMemberPhones: vi.fn().mockResolvedValue(new Set()),
  findActiveMarketingConsentPhones: vi.fn().mockResolvedValue(new Set()),
}))
vi.mock('@/infrastructure/supabase/repositories/import-batch-repository', () => ({
  insertImportBatch: vi.fn(),
  updateImportBatchCounts: vi.fn(),
}))
vi.mock('@/infrastructure/supabase/repositories/consent-record-repository', () => ({
  insertConsentRecord: vi.fn(),
}))
vi.mock('@/application/emit-event', () => ({ emitEvent: vi.fn().mockResolvedValue('event-id') }))
vi.mock('@/application/create-or-get-member', () => ({ createOrGetMember: vi.fn() }))

import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { findOptedOutMarketingPhones } from '@/infrastructure/supabase/repositories/marketing-opt-out-lookup'
import { insertConsentRecord } from '@/infrastructure/supabase/repositories/consent-record-repository'
import { createOrGetMember } from '@/application/create-or-get-member'
import type { ConsentRecord } from '@/domain/entities/consent-record'
import { importContactsBatch } from '../import-contacts-batch'
import { previewContactsBatch } from '../preview-contacts-batch'

const STORED_OPT_OUTS = new Set(['+85291110001', '+85291234567'])
const METADATA = {
  source: 'paper-list-2026-Q1',
  dateRangeStart: new Date('2025-11-01T00:00:00.000Z'),
  dateRangeEnd: new Date('2026-01-31T00:00:00.000Z'),
  consentTextShown: 'I agree to receive marketing messages from Demo Cafe.',
  consentChannel: 'generic' as const,
  proofUrl: null,
}
const NOW = new Date('2026-05-04T12:00:00.000Z')

function membersClient() {
  const chain: Record<string, unknown> = {}
  chain.eq = vi.fn().mockReturnValue(chain)
  chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
  return { from: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue(chain) }) }
}

const commit = (phone: string) =>
  importContactsBatch({
    restaurantId: 'rest-1', createdBy: 'auth-user-1', metadata: METADATA,
    rows: [{ phoneE164: phone, name: 'Chan Tai Man 陳大文' }],
    mergeExistingMembers: true, tagIds: [], now: NOW,
  })
const preview = (phone: string) =>
  previewContactsBatch({ restaurantId: 'rest-1', metadata: METADATA, rows: [{ phoneE164: phone, name: null }], now: NOW })
const insertedPhones = () =>
  vi.mocked(insertConsentRecord).mock.calls.map(([record]) => (record as ConsentRecord).snapshot.phoneE164)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createServerSupabaseClient).mockReturnValue(membersClient() as never)
  vi.mocked(findOptedOutMarketingPhones).mockImplementation(
    async (_rid, phones) => new Set(phones.filter((p) => STORED_OPT_OUTS.has(p)))
  )
  vi.mocked(createOrGetMember).mockResolvedValue({ outcome: 'created', memberId: 'mem-1' } as never)
})

// Formats of a STOP'd phone that resolve to its canonical key.
const STOPPED_VARIANTS: Array<[string, string]> = [
  ['+852 9111 0001', '+85291110001'],
  ['(852)91110001', '+85291110001'],
  ['85291110001', '+85291110001'],
  ['+852.9123.4567', '+85291234567'],
]

describe('WAQ-019 r1: a formatting variant of an opted-out phone is skipped, never re-granted', () => {
  it.each(STOPPED_VARIANTS)('preview: %s is matched as opted out under %s', async (raw, canonical) => {
    const result = await preview(raw)

    expect(result.rows.map((r) => r.phoneE164)).toEqual([canonical])
    expect(result.lookups.optedOutPhones).toEqual([canonical])
    expect(findOptedOutMarketingPhones).toHaveBeenCalledWith('rest-1', [canonical])
  })

  it.each(STOPPED_VARIANTS)('commit: %s lands in the opted-out bucket, no member work, no consent row', async (raw, canonical) => {
    const result = await commit(raw)

    expect(result.optedOutPhones).toEqual([canonical])
    expect(result.inserted).toBe(0)
    expect(result.rejected).toEqual([])
    expect(insertConsentRecord).not.toHaveBeenCalled()
    expect(createOrGetMember).not.toHaveBeenCalled()
  })

  // '+852.9111.0001' has no strict E.164 form and libphonenumber rates 9111 xxxx not valid
  // for HK, so resolveLegacyMemberE164 throws: it is rejected as invalid_phone, never imported.
  it('+852.9111.0001 (unresolvable dotted form) is rejected invalid_phone in preview and commit, no consent row', async () => {
    const shown = await preview('+852.9111.0001')
    expect(shown.rows).toEqual([])
    expect(shown.rejected).toEqual([{ phoneE164: '+852.9111.0001', reason: 'invalid_phone' }])

    const result = await commit('+852.9111.0001')
    expect(result.inserted).toBe(0)
    expect(result.rejected.map((r) => [r.phoneE164, r.reason])).toEqual([['+852.9111.0001', 'invalid_phone']])
    expect(insertConsentRecord).not.toHaveBeenCalled()
    expect(createOrGetMember).not.toHaveBeenCalled()
  })
})

describe('WAQ-019 r1: a new phone in a dotted format still imports, keyed canonically', () => {
  it('stores consent, looks up and creates the member under the canonical key', async () => {
    const result = await commit('+852.9123.4568')

    expect(findOptedOutMarketingPhones).toHaveBeenCalledWith('rest-1', ['+85291234568'])
    expect(result.inserted).toBe(1)
    expect(result.optedOutPhones).toEqual([])
    expect(insertedPhones()).toEqual(['+85291234568'])
    expect(vi.mocked(createOrGetMember).mock.calls[0][0].phoneE164.value).toBe('+85291234568')
  })

  it('preview shows the row under the canonical key', async () => {
    const result = await preview('+852.9123.4568')

    expect(result.rows.map((r) => r.phoneE164)).toEqual(['+85291234568'])
    expect(result.lookups.optedOutPhones).toEqual([])
  })
})
