/**
 * INBOX-001 W2: pure display helpers for the inbox (no React, unit-tested).
 * Times are shown in Hong Kong time, where every restaurant is.
 */
import type { InboxMessageDto } from '@/application/inbox/inbox-dto'

export const INBOX_TIME_ZONE = 'Asia/Hong_Kong'

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: INBOX_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** YYYY-MM-DD in Hong Kong. */
export function hkDay(iso: string): string {
  return dayFormat.format(new Date(iso))
}

export function formatInboxTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-HK' : 'zh-HK', { timeZone: INBOX_TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

export function formatInboxDay(day: string, locale: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-HK' : 'zh-HK', { timeZone: 'UTC', weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(y, m - 1, d)))
}

/** List rows: the time today, otherwise the date. */
export function formatListTime(iso: string, locale: string, now: Date): string {
  if (hkDay(iso) === hkDay(now.toISOString())) return formatInboxTime(iso, locale)
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-HK' : 'zh-HK', { timeZone: INBOX_TIME_ZONE, month: 'short', day: 'numeric' }).format(new Date(iso))
}

export interface DayGroup {
  day: string
  messages: InboxMessageDto[]
}

/** Consecutive messages (oldest first) grouped by Hong Kong day. */
export function groupByDay(messages: readonly InboxMessageDto[]): DayGroup[] {
  const groups: DayGroup[] = []
  for (const message of messages) {
    const day = hkDay(message.sentAt)
    const last = groups[groups.length - 1]
    if (last?.day === day) last.messages.push(message)
    else groups.push({ day, messages: [message] })
  }
  return groups
}

/** The contact's name, or their number when WhatsApp gave no name (blank counts as none). */
export function displayName(contactName: string | null, memberName: string | null, phone: string): string {
  const name = contactName?.trim() || memberName?.trim()
  return name ? name : phone
}

/** Error codes the inbox has its own sentence for; anything else reads as the generic one. */
export const INBOX_ERROR_CODES = [
  'text_empty', 'text_too_long', 'window_closed', 'rate_limited', 'conversation_resolved', 'send_failed',
  'template_not_approved', 'template_unsupported', 'opted_out', 'marketing_consent_required',
  'template_variables_count', 'template_variable_empty', 'template_variable_whitespace', 'template_variable_spaces', 'template_variable_too_long',
  'not_found', 'retry_in_progress', 'not_retryable', 'retry_text_only', 'retry_unavailable',
  'inbox_unavailable', 'forbidden', 'unauthorized', 'network', 'assigned_to_other',
] as const

export function errorKey(code: string | null): string {
  return code && (INBOX_ERROR_CODES as readonly string[]).includes(code) ? `errors.${code}` : 'errors.generic'
}
