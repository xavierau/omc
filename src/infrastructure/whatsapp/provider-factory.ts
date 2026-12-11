import { kapsoMessagingAdapter } from './kapso/messaging-adapter'
import { kapsoTemplateAdapter } from './kapso/template-adapter'
import { kapsoWebhookAdapter } from './kapso/webhook-adapter'
import { mirrorMessaging, mirrorTemplates } from './inbox-mirror'
import { suppressibleMessaging, suppressibleTemplates } from './send-suppression'
import { devFakeAllowed, devFakeMessaging, devFakeTemplates } from './dev-fake-provider'
import { automatedSendRecorder } from '@/application/inbox/inbox-deps'
import type { WhatsAppMessagingPort } from '@/domain/ports/whatsapp-messaging'
import type { WhatsAppTemplatePort } from '@/domain/ports/whatsapp-templates'
import type { WhatsAppWebhookPort } from '@/domain/ports/whatsapp-webhooks'

let messagingInstance: WhatsAppMessagingPort | null = null
let templateInstance: WhatsAppTemplatePort | null = null
let webhookInstance: WhatsAppWebhookPort | null = null
let baseMessagingInstance: WhatsAppMessagingPort | null = null
let baseTemplateInstance: WhatsAppTemplatePort | null = null

const KNOWN_PROVIDERS = new Set(['kapso'])

function getProvider(): string {
  const provider = process.env.WHATSAPP_PROVIDER ?? 'kapso'
  // INBOX-001 W2: local browser walks only; a production build refuses it.
  if (provider === 'fake') {
    if (!devFakeAllowed(process.env.NODE_ENV)) throw new Error('WHATSAPP_PROVIDER=fake is refused outside development and test')
    return provider
  }
  if (!KNOWN_PROVIDERS.has(provider)) {
    throw new Error(`Unknown WhatsApp provider: "${provider}". Valid: ${[...KNOWN_PROVIDERS].join(', ')}`)
  }
  return provider
}

function createMessaging(provider: string): WhatsAppMessagingPort {
  if (provider === 'kapso') return kapsoMessagingAdapter
  if (provider === 'fake') return devFakeMessaging()
  throw new Error(`No messaging adapter for provider: ${provider}`)
}

function createTemplates(provider: string): WhatsAppTemplatePort {
  if (provider === 'kapso') return kapsoTemplateAdapter
  if (provider === 'fake') return devFakeTemplates()
  throw new Error(`No template adapter for provider: ${provider}`)
}

/** INBOX-001 W2e (review r2 #5): the dev fake replaces sends only; inbound webhooks are Kapso's either way. */
function createWebhooks(provider: string): WhatsAppWebhookPort {
  if (provider === 'kapso' || provider === 'fake') return kapsoWebhookAdapter
  throw new Error(`No webhook adapter for provider: ${provider}`)
}

/**
 * INBOX-001 R9: every automated send goes through these, decorated so it is
 * mirrored into the diner's inbox thread (inbox-mirror.ts). W2c F3: the outer
 * layer refuses sends made inside a handover suppression scope (send-suppression.ts).
 */
export function getMessagingProvider(): WhatsAppMessagingPort {
  if (!messagingInstance) messagingInstance = suppressibleMessaging(mirrorMessaging(getBaseMessagingProvider(), automatedSendRecorder()))
  return messagingInstance
}

export function getTemplateProvider(): WhatsAppTemplatePort {
  if (!templateInstance) templateInstance = suppressibleTemplates(mirrorTemplates(getBaseTemplateProvider(), automatedSendRecorder()))
  return templateInstance
}

/** The undecorated ports: staff sends (INBOX-001 W2) record themselves with authorship, so they must not be mirrored. */
export function getBaseMessagingProvider(): WhatsAppMessagingPort {
  if (!baseMessagingInstance) baseMessagingInstance = createMessaging(getProvider())
  return baseMessagingInstance
}

export function getBaseTemplateProvider(): WhatsAppTemplatePort {
  if (!baseTemplateInstance) baseTemplateInstance = createTemplates(getProvider())
  return baseTemplateInstance
}

export function getWebhookProvider(): WhatsAppWebhookPort {
  if (!webhookInstance) webhookInstance = createWebhooks(getProvider())
  return webhookInstance
}

export function _resetProviders(): void {
  messagingInstance = null
  templateInstance = null
  webhookInstance = null
  baseMessagingInstance = null
  baseTemplateInstance = null
}

/** Test seam (INBOX-001 R16): put fakes under the decorators so no test can reach Kapso. */
export function _setBaseProvidersForTest(fakes: { messaging: WhatsAppMessagingPort; templates: WhatsAppTemplatePort }): void {
  _resetProviders()
  baseMessagingInstance = fakes.messaging
  baseTemplateInstance = fakes.templates
}
