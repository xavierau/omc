/**
 * INBOX-001 R12 / spec AC-13 (PDPO DPP2): inbox message bodies, and the text
 * and raw payloads of whatsapp_messages, go after 90 days; a conversation goes
 * 12 months after its last message. The SQL sweep (run_inbox_prune) receives
 * these numbers and holds no literals of its own.
 */
export const INBOX_BODY_RETENTION_DAYS = 90
export const INBOX_CONVERSATION_RETENTION_MONTHS = 12
