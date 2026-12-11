// INBOX-002 W1 AC-SCHEMA: migration 115 against the code that uses it
// (memory incident_int001_fakes_hid_schema_mismatch). Mocked clients accept
// any column or parameter name; this test reads the migrations SQL instead.
// It also feeds the repositories recorded snake_case rows, so the mappers are
// checked on the shape PostgREST really returns (the slot-DB test feeds them
// rows from real Postgres).
import path from 'node:path'
import fs from 'node:fs'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/supabase/client', () => ({ createServerSupabaseClient: vi.fn() }))

import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { recordingSupabase, filtersOf } from '@/test-utils/recording-supabase'
import { columnsForTable } from './schema-contract/parse-schema'
import { repositoryColumnsByTable } from './schema-contract/parse-repository-columns'
import { inboxAssignmentStore, toAssignOutcome, toClaimOutcome } from '../inbox-assignment-repository'
import { staffInboxStore, toConversationRow } from '../inbox-staff-repository'
import { inboxAudit } from '../inbox-staff-lookups'

const REPOS = path.join(process.cwd(), 'src/infrastructure/supabase/repositories')
const MIGRATIONS = path.join(process.cwd(), 'supabase/migrations')
const M115 = fs.readFileSync(path.join(MIGRATIONS, '115_inbox_assignment_live_signals.sql'), 'utf8')

/** The LATEST definition of a function across all migrations: its parameter names and RETURNS TABLE columns. */
function latestFunction(name: string): { params: string[]; returns: string[] } {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  let found: { params: string[]; returns: string[] } | null = null
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS, file), 'utf8')
    const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION ${name}\\(([\\s\\S]*?)\\)\\s*RETURNS (TABLE \\(([\\s\\S]*?)\\)|\\w+)`, 'g')
    for (const m of sql.matchAll(re)) {
      const names = (list: string) => list.split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean)
      found = { params: names(m[1]), returns: m[3] ? names(m[3]) : [] }
    }
  }
  if (!found) throw new Error(`no CREATE FUNCTION ${name}`)
  return found
}

/** The keys a repository passes to `.rpc('name', { ... })`. */
function rpcArgs(file: string, name: string): string[] {
  const source = fs.readFileSync(path.join(REPOS, file), 'utf8')
  const m = new RegExp(`rpc\\('${name}',\\s*\\{([\\s\\S]*?)\\}\\)`).exec(source)
  if (!m) throw new Error(`${file} does not call ${name}`)
  return [...m[1].matchAll(/(p_[a-z_]+):/g)].map((k) => k[1])
}

describe('AC-SCHEMA 115 tables and columns', () => {
  it('AC-SCHEMA inbox_live_signals has exactly the four PII-free columns plus the random surrogate key (R6, F3)', () => {
    expect([...columnsForTable('inbox_live_signals')].sort()).toEqual(['changed_at', 'conversation_id', 'id', 'kind', 'restaurant_id'])
    expect(M115).toContain('id UUID PRIMARY KEY DEFAULT gen_random_uuid()')
    expect(M115).not.toMatch(/conversation_id UUID PRIMARY KEY/)
  })

  it('AC-SCHEMA inbox_conversations gains assigned_user_id and assigned_at', () => {
    const cols = columnsForTable('inbox_conversations')
    expect(cols.has('assigned_user_id') && cols.has('assigned_at')).toBe(true)
  })

  it('AC-SCHEMA every column the inbox repositories select or filter exists on its table', () => {
    for (const file of ['inbox-staff-repository.ts', 'inbox-assignment-repository.ts']) {
      for (const [table, used] of repositoryColumnsByTable(path.join(REPOS, file))) {
        const schema = columnsForTable(table)
        expect([...used].filter((c) => !schema.has(c)), `${file} → ${table}`).toEqual([])
      }
    }
    const source = fs.readFileSync(path.join(REPOS, 'inbox-assignment-repository.ts'), 'utf8')
    const filters = [...source.matchAll(/\.(?:eq|in|order)\(\s*'([a-z_]+)'/g)].map((m) => m[1])
    expect(filters.length).toBeGreaterThan(0)
    for (const c of filters) expect(columnsForTable('user_tenants').has(c), c).toBe(true)
  })

  it('AC-SCHEMA the repositories pass exactly the parameters the latest function definitions take', () => {
    for (const [file, fn] of [
      ['inbox-assignment-repository.ts', 'inbox_claim_conversation'],
      ['inbox-assignment-repository.ts', 'inbox_assign_conversation'],
      ['inbox-staff-repository.ts', 'list_inbox_conversations'],
      ['inbox-staff-repository.ts', 'discard_inbox_staff_send'],
      ['inbox-message-repository.ts', 'finish_inbox_staff_send'],
    ] as const) {
      expect(rpcArgs(file, fn).sort(), fn).toEqual(latestFunction(fn).params.sort())
    }
  })

  it('AC-SCHEMA the row fields the mappers read are columns the functions return', () => {
    expect(latestFunction('inbox_claim_conversation').returns).toEqual(['outcome', 'assignee_user_id', 'previous_user_id'])
    expect(latestFunction('inbox_assign_conversation').returns).toEqual(['outcome', 'previous_user_id'])
    expect(latestFunction('list_inbox_conversations').returns).toContain('assigned_user_id')
  })

  it("AC-SCHEMA the kind CHECK matches the four kinds (R6) and the views 'mine' / 'unassigned' exist in SQL (AC-5)", () => {
    expect(M115).toContain("kind TEXT NOT NULL CHECK (kind IN ('message', 'status', 'assignment', 'state'))")
    expect(M115).toMatch(/WHEN 'mine' THEN[\s\S]*?c\.assigned_user_id = p_actor_user_id/)
    expect(M115).toMatch(/WHEN 'unassigned' THEN c\.resolved_at IS NULL AND c\.assigned_user_id IS NULL/)
  })
})

describe('AC-SCHEMA repositories on recorded PostgREST rows', () => {
  let rec: ReturnType<typeof recordingSupabase>
  const use = (results: Parameters<typeof recordingSupabase>[0]) => {
    rec = recordingSupabase(results)
    vi.mocked(createServerSupabaseClient).mockReturnValue(rec.client as never)
  }
  beforeEach(() => vi.clearAllMocks())

  it('maps claim rows; an unknown or holder-less row is never a claim', () => {
    expect(toClaimOutcome({ outcome: 'claimed', assignee_user_id: 'u1', previous_user_id: null })).toEqual({ kind: 'claimed' })
    expect(toClaimOutcome({ outcome: 'taken_over', assignee_user_id: 'u1', previous_user_id: 'u0' })).toEqual({ kind: 'taken_over', previousUserId: 'u0' })
    expect(toClaimOutcome({ outcome: 'taken_over', assignee_user_id: 'u1', previous_user_id: null })).toEqual({ kind: 'not_found' })
    expect(toClaimOutcome({ outcome: 'resolved', assignee_user_id: null, previous_user_id: null })).toEqual({ kind: 'resolved' })
    expect(toClaimOutcome({ outcome: 'already_mine', assignee_user_id: 'u1', previous_user_id: 'u1' })).toEqual({ kind: 'already_mine' })
    expect(toClaimOutcome({ outcome: 'assigned_to_other', assignee_user_id: 'u2', previous_user_id: 'u2' })).toEqual({ kind: 'assigned_to_other', assigneeUserId: 'u2' })
    expect(toClaimOutcome({ outcome: 'assigned_to_other', assignee_user_id: null })).toEqual({ kind: 'not_found' })
    expect(toClaimOutcome({ outcome: 'surprise' })).toEqual({ kind: 'not_found' })
    expect(toClaimOutcome(null)).toEqual({ kind: 'not_found' })
  })

  it('maps assign rows', () => {
    expect(toAssignOutcome({ outcome: 'assigned', previous_user_id: 'u1' })).toEqual({ kind: 'assigned', previousUserId: 'u1' })
    expect(toAssignOutcome({ outcome: 'assigned', previous_user_id: null })).toEqual({ kind: 'assigned', previousUserId: null })
    expect(toAssignOutcome({ outcome: 'unchanged', previous_user_id: 'u1' })).toEqual({ kind: 'unchanged' })
    expect(toAssignOutcome({ outcome: 'invalid_target', previous_user_id: null })).toEqual({ kind: 'invalid_target' })
    expect(toAssignOutcome({ outcome: 'not_found', previous_user_id: null })).toEqual({ kind: 'not_found' })
  })

  it('claim / assign call their functions with the restaurant id; errors name the operation and code only', async () => {
    use([{ data: [{ outcome: 'claimed', assignee_user_id: 'u', previous_user_id: null }] }, { data: [{ outcome: 'unchanged', previous_user_id: 'u' }] }, { error: { message: 'x', code: '42501' } as never }])
    expect(await inboxAssignmentStore.claim('r', 'c', { actorUserId: 'u', expectedUserId: 'e', forSend: false })).toEqual({ kind: 'claimed' })
    expect(await inboxAssignmentStore.assign('r', 'c', null)).toEqual({ kind: 'unchanged' })
    expect(rec.queries.map((q) => [q.table, q.calls[0]])).toEqual([
      ['rpc:inbox_claim_conversation', ['rpc', { p_restaurant_id: 'r', p_conversation_id: 'c', p_actor_user_id: 'u', p_expected_user_id: 'e', p_for_send: false }]],
      ['rpc:inbox_assign_conversation', ['rpc', { p_restaurant_id: 'r', p_conversation_id: 'c', p_target_user_id: null }]],
    ])
    await expect(inboxAssignmentStore.claim('r', 'c', { actorUserId: 'u', expectedUserId: null, forSend: true })).rejects.toThrow('inbox.claim failed: 42501')
  })

  it('F4 discardStaffSend calls discard_inbox_staff_send with the restaurant id; true only on TRUE', async () => {
    use([{ data: true }, { data: false }, { error: { message: 'x', code: '42501' } as never }])
    expect(await staffInboxStore.discardStaffSend('r', 'm')).toBe(true)
    expect(await staffInboxStore.discardStaffSend('r', 'm')).toBe(false)
    expect(rec.queries[0].calls[0]).toEqual(['rpc', { p_restaurant_id: 'r', p_message_id: 'm' }])
    await expect(staffInboxStore.discardStaffSend('r', 'm')).rejects.toThrow('inbox.discard_staff_send failed: 42501')
  })

  it("inboxUserIds reads only this restaurant's admin and staff user ids", async () => {
    use([{ data: [{ user_id: 'u1' }, { user_id: 'u2' }] }])
    expect(await inboxAssignmentStore.inboxUserIds('r')).toEqual(['u1', 'u2'])
    const q = rec.queries[0]
    expect(q.table).toBe('user_tenants')
    expect(q.calls[0]).toEqual(['select', 'user_id'])
    expect(filtersOf(q)).toEqual(['eq:restaurant_id=r', 'in:role=admin,staff'])
  })

  it('the list passes the viewer to SQL and maps assigned_user_id; findConversation selects it', async () => {
    use([{ data: [{ id: 'c', phone_e164: '+999', unread_count: 0, last_message_at: 't', assigned_user_id: 'u9' }] }, { data: { id: 'c', phone_e164: '+999', assigned_user_id: 'u8' } }, { data: null }])
    const rows = await staffInboxStore.list('r', 'mine', null, 51, 'viewer')
    expect(rows[0].assignedUserId).toBe('u9')
    expect(rec.queries[0].calls[0]).toEqual(['rpc', expect.objectContaining({ p_view: 'mine', p_actor_user_id: 'viewer' })])
    const ref = await staffInboxStore.findConversation('r', 'c')
    expect(ref?.assignedUserId).toBe('u8')
    expect(String(rec.queries[1].calls[0][1])).toContain('assigned_user_id')
    expect(toConversationRow({ id: 'c', assigned_user_id: null }).assignedUserId).toBeNull()
  })

  it('R5 the audit adapter writes old and new assignee ids into details, and nothing else new', async () => {
    use([{ data: null }, { data: null }])
    await inboxAudit.record({ action: 'inbox.reassign', actorUserId: 'a', restaurantId: 'r', conversationId: 'c', messageId: null, assignment: { fromUserId: 'x', toUserId: 'y' } })
    await inboxAudit.record({ action: 'inbox.resolve', actorUserId: 'a', restaurantId: 'r', conversationId: 'c', messageId: null })
    expect(rec.queries.map((q) => q.calls[0])).toEqual([
      ['insert', { user_id: 'a', action: 'inbox.reassign', resource_type: 'inbox_conversation', resource_id: 'c', details: { restaurant_id: 'r', conversation_id: 'c', message_id: null, from_user_id: 'x', to_user_id: 'y' } }],
      ['insert', { user_id: 'a', action: 'inbox.resolve', resource_type: 'inbox_conversation', resource_id: 'c', details: { restaurant_id: 'r', conversation_id: 'c', message_id: null } }],
    ])
  })
})
