// EATS-001 P1 r6 bug A: /member/query answered 500 on every found-member path
// because the repository selected and ordered by members.created_at, a column
// the members table never had (it is joined_at). The recording fake accepts any
// column; this test reads the migrations (memory: incident_int001_fakes_hid_schema_mismatch).
import path from 'node:path'
import fs from 'node:fs'
import { describe, it, expect } from 'vitest'
import { columnsForTable } from './schema-contract/parse-schema'
import { repositoryColumnsByTable } from './schema-contract/parse-repository-columns'

const FILE = path.join(process.cwd(), 'src/infrastructure/supabase/repositories/eats365-member-repository.ts')

describe('EATS-001 schema contract: eats365-member-repository matches the members table', () => {
  it('selects only columns that exist on members', () => {
    const used = repositoryColumnsByTable(FILE).get('members') ?? new Set<string>()
    expect(used.size).toBeGreaterThan(0)
    expect([...used].filter((c) => !columnsForTable('members').has(c)).sort()).toEqual([])
  })

  it('filters and orders only on columns of members', () => {
    const used = [...fs.readFileSync(FILE, 'utf8').matchAll(/\.(?:eq|in|order)\(\s*'([a-z_]+)'/g)].map((m) => m[1])
    expect(used.length).toBeGreaterThan(0)
    expect(used.filter((c) => !columnsForTable('members').has(c))).toEqual([])
  })
})
