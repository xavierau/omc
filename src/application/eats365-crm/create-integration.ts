import { randomBytes } from 'node:crypto'
import { createPosIntegration } from '@/infrastructure/supabase/repositories/pos-integration-repository'
import { generateEats365Key, hashEats365Key } from './key'

// EATS-001 R1 + R2: a new Eats365 integration. The SID is its id; the key is
// returned once to the caller and only its SHA-256 is stored. P1 caller:
// scripts/eats365-crm-setup.ts. Rotation in P1 = a new integration (OR-5).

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
    credentials: { key_sha256: hashEats365Key(key) },
  })
  return { sid, key }
}
