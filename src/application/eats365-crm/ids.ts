const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Our member, coupon and redemption ids are UUIDs; anything else cannot exist here. */
export function isOurId(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID.test(value)
}
