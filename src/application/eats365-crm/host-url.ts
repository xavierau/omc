// EATS-002 (plan step 4): the CRM host URL the restaurant gives Eats365.
// Eats365 appends /member/query, /transaction/close, ... to it (spec OQ-2).

export const DEFAULT_EATS365_CRM_PUBLIC_BASE_URL = 'https://app.ohmyclient.io/api/integrations/eats365'

export function eats365CrmHostUrl(env: Record<string, string | undefined> = process.env): string {
  const configured = env.EATS365_CRM_PUBLIC_BASE_URL?.trim()
  return (configured || DEFAULT_EATS365_CRM_PUBLIC_BASE_URL).replace(/\/+$/, '')
}
