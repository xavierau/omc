// EATS-001 spec OQ-1: the bare contract paths are rewritten only on the hosts
// in EATS365_CRM_HOSTS; /coupon/<code> stays the coupon page everywhere else.
// Matched here with Next's own `has` matcher (anchored regex on the hostname).
import { describe, it, expect } from 'vitest'
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination'
import { eats365CrmHostRewrites, EATS365_CONTRACT_PATHS } from '../crm-host-rewrites'

const HOST = 'omc-eats365-dev.activedevelopment.cloud'

function matches(rule: { has: Array<{ type: 'host'; value: string }> }, host: string): boolean {
  const req = { headers: { host } } as never
  return matchHas(req, {}, rule.has, []) !== false
}

describe('eats365CrmHostRewrites', () => {
  it('unset or empty -> no rewrites at all', () => {
    expect(eats365CrmHostRewrites(undefined)).toEqual([])
    expect(eats365CrmHostRewrites(' , ')).toEqual([])
  })

  it('one rule per contract path into /api/integrations/eats365', () => {
    const rules = eats365CrmHostRewrites(HOST)
    expect(rules.map((r) => [r.source, r.destination])).toEqual(
      EATS365_CONTRACT_PATHS.map((p) => [p, `/api/integrations/eats365${p}`])
    )
    expect(rules.map((r) => r.source)).toEqual(expect.arrayContaining(['/coupon/redeem', '/coupon/rollback', '/member/query']))
  })

  it('applies on a listed host (any case, with a port) and on no other host', () => {
    const [rule] = eats365CrmHostRewrites(`${HOST}, crm.example.test`)
    expect(matches(rule, HOST)).toBe(true)
    expect(matches(rule, `${HOST.toUpperCase()}:443`)).toBe(true)
    expect(matches(rule, 'crm.example.test')).toBe(true)
    for (const other of ['localhost:3000', 'crm.invspot.com', `x${HOST}`, `${HOST}.evil.test`, 'omc-eats365-devXactivedevelopment.cloud']) {
      expect(matches(rule, other)).toBe(false)
    }
  })

  it('ignores entries that are not hostnames (no regex injection)', () => {
    expect(eats365CrmHostRewrites('.*')).toEqual([])
    expect(eats365CrmHostRewrites('a|b, (x)')).toEqual([])
  })

  it('only /coupon/redeem and /coupon/rollback are claimed under /coupon/, so /coupon/<code> pages are untouched', () => {
    const couponPaths = eats365CrmHostRewrites(HOST).map((r) => r.source).filter((s) => s.startsWith('/coupon/'))
    expect(couponPaths).toEqual(['/coupon/redeem', '/coupon/rollback'])
  })
})
