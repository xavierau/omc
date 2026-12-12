/**
 * INBOX-003 D4, W1a's MediaRouting (threat R10): a pilot photo / voice note,
 * once the media job has stored it (or failed to), goes through today's
 * unmatched-text chain (opt-out check, booking router, reply agent, fallback
 * menu) as a text message whose text is the caption, or '[photo]' /
 * '[voice message]' without one. The media bytes are ignored here: W1b swaps
 * this implementation for the Gemini media one (INBOX_MEDIA_AI, D8).
 *
 * Lazy-path parity with the webhook: the job runs after the webhook answered,
 * so the handover is checked again here. While staff hold the conversation
 * the bot stays silent, as routeMessage's gate would have kept it.
 */
import { mediaRoutingText, type MediaRouting } from '@/domain/inbox/media-routing'
import { PhoneNumber } from '@/domain/value-objects/phone-number'
import type { InboxHandoverStore } from '@/domain/ports/inbox'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { dispatchUnmatchedText } from './unmatched-text-handler'
import { startInboundClassification } from './opt-out-handler'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void

export interface UnmatchedTextMediaRoutingOptions {
  /** D8: plumbed for W1b; W1a never sends media to a model either way. */
  mediaAi: boolean
  handover: Pick<InboxHandoverStore, 'isHandoverActive'>
  log: LogFn
  now?: () => Date
}

export function unmatchedTextMediaRouting(options: UnmatchedTextMediaRoutingOptions): MediaRouting {
  const { handover, log } = options
  const now = options.now ?? (() => new Date())
  return {
    async route(input) {
      if (await handover.isHandoverActive(input.restaurantId, input.phone)) {
        log('info', 'inbox.media_route', { restaurantId: input.restaurantId, kind: input.kind, outcome: 'handover_silent' })
        return
      }
      const message: KapsoMessage = {
        messageId: input.messageId,
        from: input.phone.replace(/^\+/, ''),
        type: 'text',
        text: mediaRoutingText(input.kind, input.caption),
        timestamp: String(Math.floor(now().getTime() / 1000)),
      }
      const classification = startInboundClassification(message, input.restaurantId, log)
      const phone = PhoneNumber.create(message.from).value
      await dispatchUnmatchedText({ message, restaurantId: input.restaurantId, phone, phoneNumberId: input.phoneNumberId, log, classification })
      log('info', 'inbox.media_route', { restaurantId: input.restaurantId, kind: input.kind, outcome: 'routed', mediaAi: options.mediaAi })
    },
  }
}
