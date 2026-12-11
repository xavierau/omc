/**
 * INBOX-002 W1: psql against this tree's own throwaway Postgres
 * (scripts/inbox-slot-db.sh, port from WT_SLOT). Tests that use it run only
 * when RUN_SLOT_DB_TESTS=1 and INBOX_SLOT_PG_PORT is set; the host is always
 * 127.0.0.1, so nothing here can reach a shared or remote database.
 *
 * Connects as supabase_admin (the image's superuser) to seed and to SET ROLE
 * anon / authenticated / service_role for grant and RLS checks.
 */
import { execFile } from 'node:child_process'

export const SLOT_PG_PORT = process.env.INBOX_SLOT_PG_PORT ?? ''
export const RUN_SLOT_DB = process.env.RUN_SLOT_DB_TESTS === '1' && /^\d{4,5}$/.test(SLOT_PG_PORT)

/** Runs one simple query (several statements = one transaction); resolves with the last result, unaligned. */
export function slotSql(query: string): Promise<string> {
  const args = ['-X', '-h', '127.0.0.1', '-p', SLOT_PG_PORT, '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtAc', query]
  return new Promise((resolve, reject) => {
    execFile('psql', args, { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message))
      else resolve(stdout.trim())
    })
  })
}

/** The same query as a given API role; `sub` sets auth.uid() for authenticated (both claim settings the images read). */
export function slotSqlAs(role: 'anon' | 'authenticated' | 'service_role', query: string, sub: string | null = null): Promise<string> {
  const claims = JSON.stringify({ sub, role })
  const setup = [`SET LOCAL ROLE ${role}`, `SET LOCAL "request.jwt.claim.sub" = '${sub ?? ''}'`, `SET LOCAL "request.jwt.claims" = '${claims}'`].join('; ')
  return slotSql(`${setup}; ${query}`)
}
