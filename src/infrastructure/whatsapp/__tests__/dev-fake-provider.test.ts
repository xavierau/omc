// INBOX-001 W2 (R16): the local-walk provider never runs in production and never reaches Kapso.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { _resetProviders, getBaseMessagingProvider, getBaseTemplateProvider } from '../provider-factory'
import { devFakeAllowed } from '../dev-fake-provider'

afterEach(() => {
  vi.unstubAllEnvs()
  _resetProviders()
})

describe('WHATSAPP_PROVIDER=fake', () => {
  it('is refused in a production build', () => {
    vi.stubEnv('WHATSAPP_PROVIDER', 'fake')
    vi.stubEnv('NODE_ENV', 'production')
    expect(() => getBaseMessagingProvider()).toThrow(/refused outside development/)
    expect(devFakeAllowed(undefined)).toBe(false)
  })

  it('in development: sends succeed without network; "#fail" and "#window" script Meta failures', async () => {
    vi.stubEnv('WHATSAPP_PROVIDER', 'fake')
    vi.stubEnv('NODE_ENV', 'development')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const messaging = getBaseMessagingProvider()
    expect((await messaging.sendText('pnid', '+999550000001', 'hello')).kapsoMessageId).toMatch(/^wamid\.devfake-/)
    expect((await messaging.sendText('pnid', '+999550000001', 'x #fail')).error?.details).toContain('131026')
    expect((await messaging.sendText('pnid', '+999550000001', 'x #window')).error?.details).toContain('131047')
    expect((await getBaseTemplateProvider().sendTemplate('pnid', '+999550000001', { templateName: 't', language: 'en' })).ok).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})
