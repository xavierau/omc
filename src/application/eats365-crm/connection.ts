import {
  findPosIntegrationByIdForRestaurant,
  updatePosIntegrationIfMatches,
} from '@/infrastructure/supabase/repositories/pos-integration-repository'
import { recordIntegrationSettingsAudit } from '@/infrastructure/supabase/repositories/integration-settings-audit-repository'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import { createEats365Integration } from './create-integration'
import { eats365KeyCredentials, readEats365KeyView } from './credentials'
import { eats365CrmHostUrl } from './host-url'
import { generateEats365Key } from './key'

// EATS-002: the dashboard's only way to create an Eats365 integration, replace
// its key or switch it on/off (R1; the routes add requireTenantAdmin). Every
// lookup is scoped by restaurant AND provider (R3). Replacing the key is one
// UPDATE of the whole credentials document, so the old hash is gone the moment
// it commits (R4). Each change is written to integration_settings_audit with
// the actor; the key never is, only its last 4 (R5).
// r2 (review M1, M2): each change is a compare-and-set on what was just read.
// If another request changed or deleted the row in between, nothing is written,
// no key is returned and nothing is audited.

type Status = PosIntegration['status']

interface Scope {
  integrationId: string
  restaurantId: string
  actorUserId: string
}

export type Eats365ChangeFailure = { ok: false; reason: 'not_found' | 'conflict' }
export type RotateEats365KeyResult = { ok: true; sid: string; key: string } | Eats365ChangeFailure
export type SetEats365StatusResult = { ok: true; status: Status } | Eats365ChangeFailure

export async function connectEats365(input: { restaurantId: string; name: string; actorUserId: string }) {
  const { sid, key } = await createEats365Integration(input.restaurantId, input.name)
  await audit({ integrationId: sid, restaurantId: input.restaurantId, actorUserId: input.actorUserId }, 'eats365_key', null, key.slice(-4))
  return { sid, key, hostUrl: eats365CrmHostUrl() }
}

export async function rotateEats365Key(scope: Scope): Promise<RotateEats365KeyResult> {
  const integration = await findEats365(scope)
  if (!integration) return NOT_FOUND
  const key = generateEats365Key()
  const updated = await updatePosIntegrationIfMatches(scope.integrationId, scope.restaurantId,
    { credentials: eats365KeyCredentials(key) }, { keySha256: storedHash(integration) })
  if (!updated) return lostRace(scope)
  await audit(scope, 'eats365_key', readEats365KeyView(integration.credentials).keyLast4, key.slice(-4))
  return { ok: true, sid: integration.id, key }
}

export async function setEats365Status(scope: Scope & { status: Status }): Promise<SetEats365StatusResult> {
  const integration = await findEats365(scope)
  if (!integration) return NOT_FOUND
  if (integration.status === scope.status) return { ok: true, status: scope.status }
  const updated = await updatePosIntegrationIfMatches(scope.integrationId, scope.restaurantId,
    { status: scope.status }, { status: integration.status })
  if (!updated) return lostRace(scope)
  await audit(scope, 'status', integration.status, scope.status)
  return { ok: true, status: scope.status }
}

const NOT_FOUND: Eats365ChangeFailure = { ok: false, reason: 'not_found' }

async function findEats365(scope: Scope): Promise<PosIntegration | null> {
  const integration = await findPosIntegrationByIdForRestaurant(scope.integrationId, scope.restaurantId)
  return integration?.provider === 'eats365' ? integration : null
}

function storedHash(integration: PosIntegration): string | null {
  const hash = integration.credentials?.key_sha256
  return typeof hash === 'string' ? hash : null
}

/** The compare-and-set matched no row: still there = someone changed it first. */
async function lostRace(scope: Scope): Promise<Eats365ChangeFailure> {
  return (await findEats365(scope)) ? { ok: false, reason: 'conflict' } : NOT_FOUND
}

/** The change has already committed; a failed audit write must not hide the
 * new key from the admin (the old one is dead), so it is logged, not thrown. */
async function audit(scope: Scope, field: string, oldValue: string | null, newValue: string | null): Promise<void> {
  try {
    const { integrationId, restaurantId, actorUserId } = scope
    await recordIntegrationSettingsAudit({ integrationId, restaurantId, actorUserId, field, oldValue, newValue })
  } catch (error) {
    console.error('eats365.audit_failed', {
      integrationId: scope.integrationId,
      field,
      reason: error instanceof Error ? error.message : 'unknown',
    })
  }
}
