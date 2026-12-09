/**
 * INBOX-001 O1 / F1 / F2 / R6: the handover to a person. This module is the
 * one place that decides whether an inbound message gets a bot reply.
 *
 * Triggers (F1): the AI agent's handoff_to_staff tool, a handover keyword
 * (the whole trimmed message, case-insensitive), or a staff reply. Resolving
 * the conversation ends it (F2).
 *
 * While a conversation is handed over, no reply of any kind is sent to the
 * diner's inbound messages (O1). STOP is still recorded, without its
 * confirmation (F4). A handover keyword starts the handover and itself gets no
 * reply. A failed handover lookup (null) lets the bot reply (threat O4).
 */
export type HandoverReason = 'agent' | 'keyword' | 'staff_reply'

export const HANDOVER_KEYWORDS: readonly string[] = ['真人', '人工', '客服', 'human', 'staff', 'agent']

export function isHandoverKeyword(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return false
  return HANDOVER_KEYWORDS.includes(text.trim().toLowerCase())
}

export type InboundReplyDecision = 'reply' | 'silent' | 'start_handover' | 'record_stop_only'

export interface InboundReplyInput {
  /** null = the lookup failed. */
  readonly handoverActive: boolean | null
  /** The diner's text for a text message, else null. */
  readonly text: string | null
  /** The router classified the message as STOP / opt-out. */
  readonly isStop: boolean
}

export function decideInboundReply(input: InboundReplyInput): InboundReplyDecision {
  if (isHandoverKeyword(input.text)) return 'start_handover'
  if (input.handoverActive !== true) return 'reply'
  return input.isStop ? 'record_stop_only' : 'silent'
}

export function botMaySendReply(decision: InboundReplyDecision): boolean {
  return decision === 'reply'
}
