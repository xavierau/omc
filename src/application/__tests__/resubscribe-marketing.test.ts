import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/supabase/repositories/consent-record-repository', () => ({
  findActiveConsent: vi.fn(),
  insertConsentRecord: vi.fn(),
  upgradeToOptedIn: vi.fn(),
}))
vi.mock('@/infrastructure/supabase/repositories/member-repository', () => ({
  findMemberStatus: vi.fn(),
  reactivateMember: vi.fn(),
}))
vi.mock('@/infrastructure/supabase/repositories/restaurant-repository', () => ({
  getRestaurantName: vi.fn(),
}))

import {
  resubscribeMarketing,
  START_KEYWORD_CONSENT_SOURCE,
} from '../resubscribe-marketing'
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

const R = 'r-1'
const M = 'm-1'
const PHONE = '+85291234567'
const input = {
  restaurantId: R,
  memberId: M,
  phoneE164: PHONE,
  source: START_KEYWORD_CONSENT_SOURCE,
  sourceReference: 'wamid.start.1',
}

function marketing(status: 'opted_in' | 'pending'): ConsentRecord {
  const base = { id: 'c-0', restaurantId: R, memberId: M, phoneE164: PHONE, category: 'marketing' as const, source: 'x' }
  return status === 'opted_in' ? ConsentRecord.grant(base) : ConsentRecord.markPending(base)
}

/**
 * In-memory stand-in for the two tables, with the real partial-unique rule:
 * at most one opted_in/pending marketing row per (tenant, phone).
 */
function useFakeTables(start: { status: 'active' | 'unsubscribed'; active: ConsentRecord | null }) {
  const state = { memberStatus: start.status, active: start.active, inserted: [] as ConsentRecord[] }
  vi.mocked(findMemberStatus).mockImplementation(async () => state.memberStatus)
  vi.mocked(findActiveConsent).mockImplementation(async () => state.active)
  vi.mocked(insertConsentRecord).mockImplementation(async (rec) => {
    if (state.active) throw new ConsentImportError('duplicate_active', 'exists')
    state.active = rec
    state.inserted.push(rec)
  })
  vi.mocked(reactivateMember).mockImplementation(async () => {
    if (state.memberStatus !== 'unsubscribed') return false
    state.memberStatus = 'active'
    return true
  })
  return state
}

describe('resubscribeMarketing (WAQ-015)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getRestaurantName).mockResolvedValue('Demo Cafe')
    vi.mocked(upgradeToOptedIn).mockResolvedValue(true)
  })

  it('opted-out member: grants ONE strong marketing consent sourced to the wamid and sets status active', async () => {
    const state = useFakeTables({ status: 'unsubscribed', active: null })

    const outcome = await resubscribeMarketing(input)

    expect(outcome).toBe('resubscribed')
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted[0].snapshot).toMatchObject({
      restaurantId: R,
      memberId: M,
      phoneE164: PHONE,
      category: 'marketing',
      status: 'opted_in',
      consentGrade: 'strong',
      source: 'whatsapp_start_keyword',
      sourceReference: 'wamid.start.1',
      businessNameShown: 'Demo Cafe',
    })
    expect(reactivateMember).toHaveBeenCalledWith(R, M)
    expect(state.memberStatus).toBe('active')
  })

  it('repeat START (double send): no second active consent row, already_active, no throw', async () => {
    const state = useFakeTables({ status: 'unsubscribed', active: null })

    await resubscribeMarketing(input)
    const second = await resubscribeMarketing({ ...input, sourceReference: 'wamid.start.2' })

    expect(second).toBe('already_active')
    expect(state.inserted).toHaveLength(1)
  })

  it('concurrent retry that lost the insert race: duplicate_active is swallowed, still resubscribed', async () => {
    useFakeTables({ status: 'unsubscribed', active: null })
    // Both deliveries read before either wrote.
    vi.mocked(findActiveConsent).mockResolvedValue(null)
    vi.mocked(findMemberStatus).mockResolvedValue('unsubscribed')

    await resubscribeMarketing(input)
    await expect(resubscribeMarketing(input)).resolves.toBe('resubscribed')
    expect(insertConsentRecord).toHaveBeenCalledTimes(2)
  })

  it('active member with opted_in marketing: already_active and NO writes', async () => {
    useFakeTables({ status: 'active', active: marketing('opted_in') })

    expect(await resubscribeMarketing(input)).toBe('already_active')
    expect(insertConsentRecord).not.toHaveBeenCalled()
    expect(upgradeToOptedIn).not.toHaveBeenCalled()
    expect(reactivateMember).not.toHaveBeenCalled()
  })

  it('active member with no marketing consent: grants consent, does not touch status', async () => {
    const state = useFakeTables({ status: 'active', active: null })

    expect(await resubscribeMarketing(input)).toBe('resubscribed')
    expect(state.inserted).toHaveLength(1)
    expect(reactivateMember).not.toHaveBeenCalled()
  })

  it('pending marketing consent: flips it to opted_in instead of inserting a second row', async () => {
    useFakeTables({ status: 'unsubscribed', active: marketing('pending') })

    expect(await resubscribeMarketing(input)).toBe('resubscribed')
    expect(upgradeToOptedIn).toHaveBeenCalledWith({ restaurantId: R, phoneE164: PHONE, category: 'marketing' })
    expect(insertConsentRecord).not.toHaveBeenCalled()
    expect(reactivateMember).toHaveBeenCalledWith(R, M)
  })

  it('an unexpected consent write error propagates (webhook 500 → retry), status untouched', async () => {
    useFakeTables({ status: 'unsubscribed', active: null })
    vi.mocked(insertConsentRecord).mockRejectedValueOnce(new Error('connection lost'))

    await expect(resubscribeMarketing(input)).rejects.toThrow(/connection lost/)
    expect(reactivateMember).not.toHaveBeenCalled()
  })

  it('business name lookup failing does not block the grant', async () => {
    const state = useFakeTables({ status: 'unsubscribed', active: null })
    vi.mocked(getRestaurantName).mockRejectedValueOnce(new Error('down'))

    expect(await resubscribeMarketing(input)).toBe('resubscribed')
    expect(state.inserted[0].snapshot.businessNameShown).toBeNull()
  })
})
