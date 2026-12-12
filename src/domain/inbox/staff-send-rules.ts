/**
 * INBOX-001 R7 / R14 / R15 (ported from ebclub EB-020 operator-send-rules,
 * rekeyed for OMC's consent records and NAMED templates): what staff may send
 * from the inbox, decided before any provider call. Each refusal is a code the
 * route answers with (422 unless noted) and the UI translates.
 */
import { placeholderNames, validateVariables, type VariableError } from './template-variables'

export const MAX_STAFF_TEXT_LENGTH = 4096
/** R14: staff sends (text, template, retry) per user per minute. */
export const STAFF_SENDS_PER_MINUTE = 30

/** What a staff message's whatsapp_messages.content_preview says: never the text (R10). */
export const STAFF_TEXT_PREVIEW = '[staff message]'

export type StaffTextError = 'text_empty' | 'text_too_long'

/** 1–4096 characters (code points), not only whitespace. */
export function staffTextError(text: string): StaffTextError | null {
  if (text.trim() === '') return 'text_empty'
  return Array.from(text).length > MAX_STAFF_TEXT_LENGTH ? 'text_too_long' : null
}

export interface InboxTemplate {
  readonly id: string
  readonly name: string
  readonly language: string
  readonly category: 'MARKETING' | 'UTILITY'
  readonly status: string
  /** The BODY component's text; null when the template has none. */
  readonly bodyText: string | null
  /** A header or button that needs its own send-time value (media, a header or URL variable): not sendable from the inbox in slice 1. */
  readonly needsExtraParams: boolean
}

export type TemplateRefusal =
  | 'template_not_approved'
  | 'template_unsupported'
  | 'opted_out'
  | 'marketing_consent_required'
  | VariableError

/** The diner's consent as the inbox needs it: the latest row per category decides. */
export interface ConsentState {
  readonly optedOut: boolean
  readonly marketingOptedIn: boolean
}

export interface ConsentRowLike {
  category: string
  status: string
  capturedAt: string
}

/**
 * Opted out = the latest row of ANY category is opted_out, or the member is
 * unsubscribed (STOP revokes every category). Marketing allowed only when the
 * latest marketing row is opted_in.
 */
export function consentStateFrom(rows: readonly ConsentRowLike[], memberUnsubscribed: boolean): ConsentState {
  const latest = new Map<string, ConsentRowLike>()
  for (const row of rows) {
    const prev = latest.get(row.category)
    if (!prev || row.capturedAt > prev.capturedAt) latest.set(row.category, row)
  }
  const statuses = [...latest.values()].map((r) => r.status)
  return {
    optedOut: memberUnsubscribed || statuses.includes('opted_out'),
    marketingOptedIn: latest.get('marketing')?.status === 'opted_in',
  }
}

/** Sendable from the inbox: approved, a body, and nothing beyond body variables. */
export function templateSendable(template: InboxTemplate): boolean {
  return template.status === 'approved' && template.bodyText !== null && !template.needsExtraParams
}

/** The first reason staff may not send this template with these values, or null. Unknown/foreign ids are the caller's 404. */
export function templateRefusal(
  template: InboxTemplate,
  values: Readonly<Record<string, string>>,
  consent: ConsentState
): TemplateRefusal | null {
  if (template.status !== 'approved') return 'template_not_approved'
  if (template.bodyText === null || template.needsExtraParams) return 'template_unsupported'
  if (consent.optedOut) return 'opted_out'
  if (template.category === 'MARKETING' && !consent.marketingOptedIn) return 'marketing_consent_required'
  return validateVariables(values, template.bodyText)
}

export function templateVariableNames(template: InboxTemplate): string[] {
  return template.bodyText ? placeholderNames(template.bodyText) : []
}

const META_CODE = /\b(1\d{5})\b/

/** "<code> <title>" from a failed provider result (≤200 chars, no free text from the provider body). */
export function providerErrorText(error: { title: string; details?: string } | undefined): string {
  const code = error?.details?.match(META_CODE)?.[1] ?? error?.title.match(META_CODE)?.[1] ?? null
  const title = error?.title ?? 'send_failed'
  return (code ? `${code} ${title}` : title).slice(0, 200)
}

/** R14: Meta 131047 (the 24 h window is closed) is its own refusal; anything else is a provider failure. */
export function sendFailureCode(errorText: string): 'window_closed' | 'send_failed' {
  return /^131047\b/.test(errorText) ? 'window_closed' : 'send_failed'
}
