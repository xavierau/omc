// BOOK-016: payment-link-repository.ts matches migration 100
// (payment_link_states) and 012 (admin_audit_logs), and the BOOK-016 write on
// merchant_payment_accounts matches 097 (memory:
// incident_int001_fakes_hid_schema_mismatch). Mocked clients accept any column; this test does not.
import path from 'node:path'
import fs from 'node:fs'
import { describe, it, expect } from 'vitest'
import { columnsForTable } from './schema-contract/parse-schema'
import { repositoryColumnsByTable } from './schema-contract/parse-repository-columns'
import { LINK_STATE_COLUMNS } from '../payment-link-repository'

const FILE = path.join(process.cwd(), 'src/infrastructure/supabase/repositories/payment-link-repository.ts')
const SOURCE = fs.readFileSync(FILE, 'utf8')

describe('BOOK-016 schema contract', () => {
  for (const table of ['payment_link_states', 'admin_audit_logs']) {
    it(`payment-link-repository.ts only selects/writes columns that exist on ${table}`, () => {
      const schema = columnsForTable(table)
      expect(schema.size).toBeGreaterThan(0)
      const used = repositoryColumnsByTable(FILE).get(table) ?? new Set<string>()
      expect(used.size).toBeGreaterThan(0)
      expect([...used].filter((c) => !schema.has(c)).sort()).toEqual([])
    })
  }

  it('the consume reads back only payment_link_states columns', () => {
    const schema = columnsForTable('payment_link_states')
    expect(LINK_STATE_COLUMNS.split(',').map((c) => c.trim()).filter((c) => !schema.has(c))).toEqual([])
  })

  it('filters only on payment_link_states columns', () => {
    const schema = columnsForTable('payment_link_states')
    const filters = [...SOURCE.matchAll(/\.(?:eq|is|gt|lt|neq)\(\s*'([a-z_]+)'/g)].map((m) => m[1])
    expect(filters.length).toBeGreaterThan(0)
    expect(filters.filter((c) => !schema.has(c))).toEqual([])
  })

  it('the BOOK-016 replace on merchant_payment_accounts writes and filters only real columns', () => {
    const schema = columnsForTable('merchant_payment_accounts')
    expect(schema.has('last_webhook_at')).toBe(true)
    const store = fs.readFileSync(path.join(process.cwd(), 'src/infrastructure/supabase/repositories/merchant-payment-account-store.ts'), 'utf8')
    const neq = [...store.matchAll(/\.neq\(\s*'([a-z_]+)'/g)].map((m) => m[1])
    expect(neq).toEqual(['status'])
  })
})
