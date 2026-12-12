import { PhoneNumber } from '@/domain/value-objects/phone-number'
import { resolveLegacyMemberE164 } from './resolve-legacy-member-e164'

/**
 * WAQ-019 r1 (code-review #299 finding 1): the ONE phone key of a contact import row,
 * shared by the commit preflight and the preview. It is the canonical E.164 the member
 * lookup stores and matches (resolveMemberId), so the opted-out lookup, the consent
 * insert (and migration 117's guard on it) and the member all see the same string: a
 * STOP diner written as '+852.9123.4567' can no longer slip past an opt-out stored
 * under '+85291234567'. Returns null for a phone either step rejects (invalid_phone).
 */
export function importContactPhoneKey(raw: string): string | null {
  try {
    return resolveLegacyMemberE164(PhoneNumber.create(raw)).value
  } catch {
    return null
  }
}
