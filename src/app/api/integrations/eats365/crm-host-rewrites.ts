// EATS-001 spec OQ-1: the Eats365 test center's "Development Host" may take a
// hostname only, so the bare contract paths are served on the hosts listed in
// EATS365_CRM_HOSTS (comma-separated). On every other host nothing changes;
// /coupon/[code] stays the coupon page. Read by next.config.ts (no imports).
// Note: `next build` bakes the list into the routes manifest; `next dev` reads it at start.

export const EATS365_CONTRACT_PATHS = [
  '/member/query',
  '/transaction/close',
  '/transaction/void',
  '/transaction/refund',
  '/coupon/redeem',
  '/coupon/rollback',
] as const

export const EATS365_API_PREFIX = '/api/integrations/eats365'

const HOSTNAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/

export interface HostRewrite {
  source: string
  destination: string
  has: Array<{ type: 'host'; value: string }>
}

export function eats365CrmHostRewrites(hostsEnv: string | undefined): HostRewrite[] {
  const hosts = (hostsEnv ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => HOSTNAME.test(h))
  if (hosts.length === 0) return []
  // Next anchors the host regex (^...$) and compares the hostname without port.
  const value = `(?:${hosts.map((h) => h.replace(/[.-]/g, '\\$&')).join('|')})`
  return EATS365_CONTRACT_PATHS.map((path) => ({
    source: path,
    destination: `${EATS365_API_PREFIX}${path}`,
    has: [{ type: 'host', value }],
  }))
}
