/**
 * INBOX-001 R16: inbox tests never reach Kapso. `installFakeWhatsAppProviders`
 * puts recording fakes under the real port decorators (provider-factory) and
 * THROWS unless the base providers then resolve to those fakes — call it in
 * the setup of every inbox test that sends.
 */
import {
  _setBaseProvidersForTest,
  getBaseMessagingProvider,
  getBaseTemplateProvider,
} from '@/infrastructure/whatsapp/provider-factory'
import type { WhatsAppMessagingPort } from '@/domain/ports/whatsapp-messaging'
import type { WhatsAppTemplatePort } from '@/domain/ports/whatsapp-templates'
import type { SendResult } from '@/domain/value-objects/send-result'

export interface FakeSend {
  method: string
  phoneNumberId: string
  to: string
}

export interface FakeWhatsApp {
  sends: FakeSend[]
  /** The text of every sendText, in order (W2b: asserts the acknowledgement wording). */
  texts: Array<{ to: string; body: string }>
  messaging: WhatsAppMessagingPort
  templates: WhatsAppTemplatePort
}

let counter = 0

function ok(): SendResult {
  counter += 1
  return { ok: true, kapsoMessageId: `wamid.fake-${Date.now()}-${counter}`, raw: {} }
}

function recorder(sends: FakeSend[], method: string) {
  return async (phoneNumberId: string, to: string): Promise<SendResult> => {
    sends.push({ method, phoneNumberId, to })
    return ok()
  }
}

function fakeMessaging(sends: FakeSend[], texts: FakeWhatsApp['texts']): WhatsAppMessagingPort {
  const sendText = recorder(sends, 'sendText')
  return {
    sendText: (phoneNumberId: string, to: string, body: string) => {
      texts.push({ to, body })
      return sendText(phoneNumberId, to)
    },
    sendImage: recorder(sends, 'sendImage'),
    sendInteractiveButtons: recorder(sends, 'sendInteractiveButtons'),
    sendInteractiveList: recorder(sends, 'sendInteractiveList'),
    sendCtaUrlButton: recorder(sends, 'sendCtaUrlButton'),
    sendInteractiveFlow: recorder(sends, 'sendInteractiveFlow'),
  }
}

function fakeTemplates(sends: FakeSend[]): WhatsAppTemplatePort {
  const refuse = async (): Promise<never> => {
    throw new Error('fake template port: management calls are not faked')
  }
  return {
    createTemplate: refuse,
    editTemplate: refuse,
    listTemplates: async () => [],
    getTemplate: async () => null,
    deleteTemplate: async () => false,
    resolveWabaId: async () => null,
    sendTemplate: recorder(sends, 'sendTemplate'),
  }
}

export function installFakeWhatsAppProviders(): FakeWhatsApp {
  const sends: FakeSend[] = []
  const texts: FakeWhatsApp['texts'] = []
  const fake = { sends, texts, messaging: fakeMessaging(sends, texts), templates: fakeTemplates(sends) }
  _setBaseProvidersForTest({ messaging: fake.messaging, templates: fake.templates })
  if (getBaseMessagingProvider() !== fake.messaging || getBaseTemplateProvider() !== fake.templates) {
    throw new Error('R16: the WhatsApp provider is not the fake; refusing to run a test that could reach Kapso')
  }
  return fake
}

/** R16 guard for tests that must prove the guard itself works. */
export function assertFakeProviders(fake: FakeWhatsApp): void {
  if (getBaseMessagingProvider() !== fake.messaging || getBaseTemplateProvider() !== fake.templates) {
    throw new Error('R16: the WhatsApp provider is not the fake; refusing to run a test that could reach Kapso')
  }
}
