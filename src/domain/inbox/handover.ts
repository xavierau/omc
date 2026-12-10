/**
 * INBOX-001 O1 / F1 / F2 / R6: the handover to a person. This module is the
 * one place that decides whether an inbound message gets a bot reply.
 *
 * Triggers (F1): the AI agent's handoff_to_staff tool, a handover keyword
 * (the whole trimmed message, case-insensitive), or a staff reply; and (O4)
 * contact-us at a restaurant whose AI agent is off. Resolving the
 * conversation ends it (F2).
 *
 * While a conversation is handed over, no reply of any kind is sent to the
 * diner's inbound messages (O1); the state-changing handlers still run with
 * their replies suppressed (W2c F3), WAQ-015's START resubscribe among them
 * (W2f). STOP is still recorded, without its confirmation (F4). A handover the diner starts (keyword or contact-us) gets
 * exactly one acknowledgement, sent only by the call that started it (O4). A
 * failed handover lookup (null) lets the bot reply (threat O4).
 */
import type { AgentMode } from '@/domain/value-objects/agent-config'

export type HandoverReason = 'agent' | 'keyword' | 'staff_reply' | 'contact_us'

/** O4: the handovers the diner starts; only these send the acknowledgement. */
export type DinerHandoverReason = Extract<HandoverReason, 'keyword' | 'contact_us'>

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

/**
 * What the webhook runs for a decision. W2c F3: `state_only` while handed over
 * (`silent`): the handlers that change state (booking confirm code, receipt
 * claim, Flow submission) still run with every bot message suppressed; routes
 * that only produce a reply stay blocked. Keyword and STOP-only run nothing more.
 */
export type InboundGate = 'reply' | 'state_only' | 'none'

export function inboundGateFor(decision: InboundReplyDecision): InboundGate {
  if (decision === 'reply') return 'reply'
  return decision === 'silent' ? 'state_only' : 'none'
}

/**
 * O4: what contact-us does. The AI is off when the reply agent's mode is
 * 'off', the same check the webhook uses before queueing the agent (an
 * unconfigured restaurant resolves to 'off'). null = the setting could not be
 * read: keep today's contact-us chain rather than guess.
 */
export type ContactUsAction = 'handover' | 'contact_flow'

export function contactUsAction(agentMode: AgentMode | null): ContactUsAction {
  return agentMode === 'off' ? 'handover' : 'contact_flow'
}
