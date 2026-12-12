/**
 * EATS-001 R8: the largest order total we accept, in dollars. Points are
 * floor(amount / POINTS_PER_DOLLAR), computed inside the migration-104 RPCs so
 * refunds can be summed per order (review F8).
 */
export const MAX_FINAL_PRICE = 100_000
