import type { InboxMediaKind } from './inbound-media'

/**
 * INBOX-003 D4 (threat R10, R11): the port the media job calls exactly once
 * per pilot photo / voice note, after storage succeeded or failed. The webhook
 * never dispatches pilot media itself.
 *
 * W1a's implementation runs today's unmatched-text chain on the caption, or on
 * the stand-in below, with `media` ignored. W1b replaces it with the Gemini
 * media version (gated by INBOX_MEDIA_AI, handed to the implementation's
 * factory).
 */
export interface MediaRoutingInput {
  restaurantId: string
  /** The WhatsApp message id (wamid): the key every routing dedupe uses. */
  messageId: string
  /** E.164, from the inbox conversation. */
  phone: string
  phoneNumberId: string
  /** The diner's caption, or null. */
  caption: string | null
  /** The plaintext bytes and their sniffed type; null when storage failed (AC-11: caption only). */
  media: { mime: string; bytes: Uint8Array } | null
  kind: InboxMediaKind
}

export interface MediaRouting {
  route(input: MediaRoutingInput): Promise<void>
}

const STAND_IN: Record<InboxMediaKind, string> = { image: '[photo]', audio: '[voice message]' }

/** The text the chain sees: the caption when there is one, else '[photo]' / '[voice message]'. */
export function mediaRoutingText(kind: InboxMediaKind, caption: string | null): string {
  const trimmed = caption?.trim() ?? ''
  return trimmed.length > 0 ? trimmed : STAND_IN[kind]
}
