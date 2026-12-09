import { describe, expect, it, vi, afterEach } from 'vitest'
import { flushInboxMirror, mirrorMessaging, mirrorTemplates, type SendRecorder } from '../inbox-mirror'
import { _resetProviders, _setBaseProvidersForTest, getMessagingProvider } from '../provider-factory'
import { assertFakeProviders, installFakeWhatsAppProviders } from '@/test-utils/fake-whatsapp-provider'
import type { WhatsAppMessagingPort } from '@/domain/ports/whatsapp-messaging'
import type { WhatsAppTemplatePort } from '@/domain/ports/whatsapp-templates'
import type { SendResult } from '@/domain/value-objects/send-result'

// INBOX-001 AC-R9 (unit) and AC-R16.
const OK: SendResult = { ok: true, kapsoMessageId: 'wamid.ok', raw: { id: 'wamid.ok' } }
const FAILED: SendResult = { ok: false, kapsoMessageId: null, raw: null, error: { title: 'kapso_send_error' } }

function baseMessaging(result: SendResult): WhatsAppMessagingPort {
  const send = vi.fn(async () => result)
  return { sendText: send, sendImage: send, sendInteractiveButtons: send, sendInteractiveList: send, sendCtaUrlButton: send, sendInteractiveFlow: send }
}

function baseTemplates(result: SendResult): WhatsAppTemplatePort {
  return {
    createTemplate: vi.fn(), editTemplate: vi.fn(), listTemplates: vi.fn(async () => []), getTemplate: vi.fn(),
    deleteTemplate: vi.fn(), resolveWabaId: vi.fn(async () => 'waba'), sendTemplate: vi.fn(async () => result),
  }
}

afterEach(() => {
  _resetProviders()
  vi.restoreAllMocks()
})

describe('inbox mirror decorator (R9)', () => {
  it('records each successful send with what the diner saw, and returns the result unchanged', async () => {
    const record = vi.fn<SendRecorder>(async () => undefined)
    const port = mirrorMessaging(baseMessaging(OK), record)
    expect(await port.sendText('pn', '+85291234567', 'hello')).toBe(OK)
    expect(await port.sendCtaUrlButton('pn', '+85291234567', 'Book', 'Book now', 'https://x.invalid/b/token')).toBe(OK)
    await flushInboxMirror()
    expect(record).toHaveBeenNthCalledWith(1, 'pn', '+85291234567', { messageType: 'text', text: 'hello', templateName: null }, OK)
    const cta = record.mock.calls[1][2]
    expect(cta.text).toBe('Book\n[Book now]')
    expect(cta.text).not.toContain('token')
  })

  it('records a template send by name', async () => {
    const record = vi.fn<SendRecorder>(async () => undefined)
    const port = mirrorTemplates(baseTemplates(OK), record)
    expect(await port.sendTemplate('pn', '+85291234567', { templateName: 'promo', language: 'zh_HK' })).toBe(OK)
    await flushInboxMirror()
    expect(record).toHaveBeenCalledWith('pn', '+85291234567', { messageType: 'template', text: null, templateName: 'promo' }, OK)
  })

  it('records nothing for a failed send, and template management passes straight through', async () => {
    const record = vi.fn<SendRecorder>(async () => undefined)
    const base = baseTemplates(FAILED)
    const port = mirrorTemplates(base, record)
    expect(await port.sendTemplate('pn', '+85291234567', { templateName: 'promo', language: 'en' })).toBe(FAILED)
    expect(await port.resolveWabaId('pn')).toBe('waba')
    await flushInboxMirror()
    expect(record).not.toHaveBeenCalled()
    expect(base.resolveWabaId).toHaveBeenCalledWith('pn')
  })

  it('a recorder that rejects or throws never fails the send, and the result comes back unchanged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const rejecting = mirrorMessaging(baseMessaging(OK), async () => { throw new Error('inbox.record_automated failed: 57014') })
    const throwing = mirrorMessaging(baseMessaging(OK), () => { throw new TypeError('boom') })
    expect(await rejecting.sendText('pn', '+85291234567', 'SENTINEL-body')).toBe(OK)
    expect(await throwing.sendImage('pn', '+85291234567', 'https://x.invalid/a.png', 'cap')).toBe(OK)
    await flushInboxMirror()
    const lines = warn.mock.calls.map((c) => String(c[0]))
    expect(lines).toHaveLength(2)
    expect(lines.join('\n')).not.toMatch(/SENTINEL|85291234567/)
  })

  it('a slow recorder does not delay the send result', async () => {
    let release: () => void = () => {}
    const slow = mirrorMessaging(baseMessaging(OK), () => new Promise<void>((r) => { release = r }))
    expect(await slow.sendText('pn', '+85291234567', 'x')).toBe(OK)
    release()
    await flushInboxMirror()
  })
})

describe('provider-factory wiring + R16 guard', () => {
  it('getMessagingProvider is the decorated fake once the fake is installed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}) // the real recorder has no DB here
    const fake = installFakeWhatsAppProviders()
    const result = await getMessagingProvider().sendText('pn-unknown', '+85291234567', 'x')
    expect(result.ok).toBe(true)
    expect(fake.sends).toEqual([{ method: 'sendText', phoneNumberId: 'pn-unknown', to: '+85291234567' }])
    await flushInboxMirror()
  })

  it('the guard throws when the base provider is anything but the fake', () => {
    const fake = installFakeWhatsAppProviders()
    _setBaseProvidersForTest({ messaging: baseMessaging(OK), templates: fake.templates })
    expect(() => assertFakeProviders(fake)).toThrow(/R16/)
  })
})
