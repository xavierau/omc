import type { PosIntegration } from '@/domain/entities/pos-integration'
import { readEats365KeyView, type Eats365KeyView } from '@/application/eats365-crm/credentials'
import { eats365CrmHostUrl } from '@/application/eats365-crm/host-url'

/**
 * Dashboard-safe projection of a POS integration. Every dashboard read MUST
 * go through this — `webhookSecret` and `credentials` never cross the route
 * boundary (T-H1). `secretLast4` lets an admin confirm which secret is
 * active without ever re-displaying it.
 */
export interface PublicIntegration {
  id: string
  restaurantId: string
  provider: PosIntegration['provider']
  name: string
  status: PosIntegration['status']
  fieldMapping: PosIntegration['fieldMapping']
  secretLast4: string | null
  createdAt: string
  updatedAt: string
  /** eats365 rows only (EATS-002 AC-2): which key is live, never the key or its hash. */
  eats365?: Eats365KeyView & { hostUrl: string }
}

export function toPublicIntegration(integration: PosIntegration): PublicIntegration {
  const base: PublicIntegration = {
    id: integration.id,
    restaurantId: integration.restaurantId,
    provider: integration.provider,
    name: integration.name,
    status: integration.status,
    fieldMapping: integration.fieldMapping,
    secretLast4: integration.webhookSecret ? integration.webhookSecret.slice(-4) : null,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  }
  if (integration.provider !== 'eats365') return base
  return { ...base, eats365: { ...readEats365KeyView(integration.credentials), hostUrl: eats365CrmHostUrl() } }
}
