import {
  findActivePosMember,
  listRedeemableMemberCoupons,
  type PosMember,
  type PosMemberLookup,
} from '@/infrastructure/supabase/repositories/eats365-member-repository'
import { parsePossibleE164Phone } from '@/infrastructure/phone/e164-parser'
import { E164Phone } from '@/domain/value-objects/e164-phone'
import { isCouponRedeemable } from '@/domain/entities/coupon'
import { hasEats365Offer, toEats365Coupon, type Eats365Coupon } from '@/domain/eats365/coupon-offer'
import { Eats365Code } from '@/domain/eats365/message-codes'
import { STANDARD_MEMBER_PLAN, type Eats365MemberPlan } from '@/domain/eats365/member-plan'
import { toStampProgressInformation, type Eats365ExtraInformation } from '@/domain/eats365/stamp-progress'
import { findStampableCampaignForMember } from '@/infrastructure/supabase/repositories/stamp-campaign-repository'
import { findMemberStampProgress } from '@/infrastructure/supabase/repositories/eats365-pos-stamp-repository'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import type { MemberQueryRequest } from './contract'
import { isOurId } from './ids'
import { parseStoredPosTerms } from './pos-terms'

// EATS-001 spec AC-3/AC-4, threat R3 + R5: one member of the calling
// integration's restaurant, with exactly the allow-listed fields.

export interface Eats365Member {
  member_id: string
  phone_number: string
  first_name: string
  last_name: string
  point_balance: number
  accumulated_points: number
  coupon_list: Eats365Coupon[]
  member_plan: Eats365MemberPlan
  /** EATS-004: stamp progress (R5); absent when the member has no stampable campaign. */
  extra_information?: Eats365ExtraInformation[]
}

export type MemberQueryResponse =
  | { member: Eats365Member; metadata: Record<string, never>; message_code: 0 }
  | { message_code: 1000; message: string }

export async function queryEats365Member(
  req: MemberQueryRequest,
  integration: PosIntegration
): Promise<MemberQueryResponse> {
  const lookup = toLookup(req)
  const member = lookup ? await findActivePosMember(integration.restaurantId, lookup) : null
  if (!member) return { message_code: Eats365Code.MEMBER_NOT_FOUND, message: 'Member is not found' }
  const [coupon_list, extra_information] = await Promise.all([
    redeemableCoupons(integration.restaurantId, member.id),
    stampProgress(integration.restaurantId, member.id),
  ])
  const found = toEats365Member(member, coupon_list)
  return { member: extra_information ? { ...found, extra_information } : found, metadata: {}, message_code: Eats365Code.OK }
}

/** EATS-004 AC-6: progress on the campaign a stamp would land on (the staff scan's resolver). */
async function stampProgress(restaurantId: string, memberId: string): Promise<Eats365ExtraInformation[] | null> {
  const campaign = await findStampableCampaignForMember(restaurantId, memberId)
  const progress = campaign ? await findMemberStampProgress(restaurantId, memberId, campaign.id) : null
  return progress ? [toStampProgressInformation(progress)] : null
}

function toLookup(req: MemberQueryRequest): PosMemberLookup | null {
  if (!req.identifier) return null // r7: '' (the schema trims) finds no one
  if (req.identifier_type === 'member_id') {
    return isOurId(req.identifier) ? { by: 'id', memberId: req.identifier } : null
  }
  // Possible, not valid: the test center's +852 90000000 is in an unassigned range (r6). The match below is exact.
  const phone = parsePossibleE164Phone(req.identifier)
  if (!(phone instanceof E164Phone)) return null
  // Members are stored as E.164 with '+'; a legacy row may lack it (spec OQ-3).
  return { by: 'phone', phones: [phone.value, phone.value.slice(1)] }
}

/**
 * The RPC already filters (review G3); the domain rules run again as a guard against drift.
 * r10: stored offer / condition lists are validated here; an invalid one is dropped (and logged).
 */
async function redeemableCoupons(restaurantId: string, memberId: string): Promise<Eats365Coupon[]> {
  return (await listRedeemableMemberCoupons(restaurantId, memberId))
    .map(({ coupon, posTerms }) => ({ coupon, stored: parseStoredPosTerms(coupon.id, posTerms) }))
    .filter(({ coupon, stored }) => isCouponRedeemable(coupon) && hasEats365Offer(coupon, stored))
    .map(({ coupon, stored }) => toEats365Coupon(coupon, stored))
}

/**
 * accumulated_points: no lifetime total is stored, so it is the current balance (spec OQ-4).
 * member_plan: one fixed plan, no discount (owner 2026-12-04).
 * phone_number: the stored E.164, no space; the test center compares '+' + dial code + national number (r9).
 */
function toEats365Member(member: PosMember, coupon_list: Eats365Coupon[]): Eats365Member {
  return {
    member_id: member.id,
    phone_number: member.phone,
    first_name: member.name ?? '',
    last_name: '',
    point_balance: member.pointsBalance,
    accumulated_points: member.pointsBalance,
    coupon_list,
    member_plan: STANDARD_MEMBER_PLAN,
  }
}
