import { describe, it, expect } from 'vitest'
import { eats365CrmHostUrl, DEFAULT_EATS365_CRM_PUBLIC_BASE_URL } from '../host-url'

describe('eats365CrmHostUrl (EATS-002 plan step 4)', () => {
  it('defaults to the production host', () => {
    expect(eats365CrmHostUrl({})).toBe(DEFAULT_EATS365_CRM_PUBLIC_BASE_URL)
    expect(eats365CrmHostUrl({ EATS365_CRM_PUBLIC_BASE_URL: '  ' })).toBe(DEFAULT_EATS365_CRM_PUBLIC_BASE_URL)
  })

  it('uses EATS365_CRM_PUBLIC_BASE_URL without a trailing slash', () => {
    expect(eats365CrmHostUrl({ EATS365_CRM_PUBLIC_BASE_URL: 'https://dev.example.com/api/integrations/eats365/' }))
      .toBe('https://dev.example.com/api/integrations/eats365')
  })
})
