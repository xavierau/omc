import { randomBytes } from 'node:crypto'
import { createPosIntegration } from '@/infrastructure/supabase/repositories/pos-integration-repository'
import { generateEats365Key } from './key'
import { eats365KeyCredentials } from './credentials'

// EATS-001 R1 + R2: a new Eats365 integration. The SID is its id; the key is
// returned once to the caller and only its SHA-256 (plus last4 and when it was
// set, EATS-002) is stored. Callers: the dashboard connect route via
// connection.ts, and scripts/eats365-crm-setup.ts for local P1 testing.

export interface NewEats365Integration {
  sid: string
  /** Shown once; never stored, logged or written anywhere by this module. */
  key: string
}

export async function createEats365Integration(restaurantId: string, name = 'Eats365 POS'): Promise<NewEats365Integration> {
  const key = generateEats365Key()
  const sid = await createPosIntegration({
    restaurantId,
    provider: 'eats365',
    name,
    status: 'active',
    // NOT NULL since migration 024; Eats365 does not sign requests, so it is never used or shown.
    webhookSecret: randomBytes(32).toString('hex'),
    fieldMapping: null,
    credentials: eats365KeyCredentials(key),
  })
  return { sid, key }
}
