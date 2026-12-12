/**
 * INBOX-001 AC-1 / R4: what the inbox stores for one inbound WhatsApp message
 * (ported from ebclub EB-020 inbound-content). Built from the message's own
 * typed fields, never a URL:
 *
 *   text                 → text.body
 *   interactive reply    → the button or list row TITLE the diner tapped
 *                          (routing keeps using the reply id)
 *   template quick reply → button.text
 *   anything else        → "[<type> message]"
 *
 * INBOX-003 D2: an image or audio message also carries its `media` (media id,
 * declared mime, caption, voice; inbound-media.ts). Its `text` stays the
 * placeholder; the inbox stores the caption as the body (ingest).
 *
 * Capped at 16,384 code points. `type` is the payload's own type, normalised
 * to a short lowercase word ('unknown' when absent or odd).
 */
import { inboundMediaOf, type InboundMedia } from './inbound-media'

export const MAX_INBOUND_TEXT_CODE_POINTS = 16_384

export interface InboundContent {
  readonly type: string
  readonly text: string
  readonly media: InboundMedia | null
}

type Obj = Record<string, unknown>

const INFERABLE_TYPES = ['text', 'interactive', 'button', 'image', 'video', 'audio', 'document', 'sticker', 'location']

function obj(value: unknown): Obj | null {
  return value && typeof value === 'object' ? (value as Obj) : null
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function placeholder(type: string): string {
  return `[${type} message]`
}

function interactiveTitle(message: Obj): string | null {
  const interactive = obj(message.interactive)
  const reply = obj(interactive?.button_reply) ?? obj(interactive?.list_reply)
  return nonEmpty(reply?.title)
}

function textFor(type: string, message: Obj): string {
  if (type === 'text') return nonEmpty(obj(message.text)?.body) ?? nonEmpty(message.text) ?? placeholder(type)
  if (type === 'interactive') return interactiveTitle(message) ?? placeholder(type)
  if (type === 'button') return nonEmpty(obj(message.button)?.text) ?? placeholder(type)
  return placeholder(type)
}

function typeOf(message: Obj): string {
  const declared = nonEmpty(message.type)
  if (declared) return /^[a-z_]{1,32}$/.test(declared) ? declared : 'unknown'
  return INFERABLE_TYPES.find((t) => message[t] !== undefined) ?? 'unknown'
}

function capCodePoints(value: string): string {
  const points = Array.from(value)
  return points.length > MAX_INBOUND_TEXT_CODE_POINTS ? points.slice(0, MAX_INBOUND_TEXT_CODE_POINTS).join('') : value
}

export function buildInboundContent(message: Obj): InboundContent {
  const type = typeOf(message)
  const media = inboundMediaOf(type, message)
  const capped = media?.caption ? { ...media, caption: capCodePoints(media.caption) } : media
  return { type, text: capCodePoints(textFor(type, message)), media: capped }
}
