import { POINTS_PER_DOLLAR } from '@/lib/constants'

/** EATS-001 R8: the largest order total we accept, in dollars. */
export const MAX_FINAL_PRICE = 100_000

/** Points an order total earns or a refund total takes back (spec AC-8, AC-10). */
export function pointsForFinalPrice(finalPrice: number): number {
  if (!Number.isFinite(finalPrice) || finalPrice <= 0) return 0
  return Math.floor(finalPrice / POINTS_PER_DOLLAR)
}
