/**
 * WAQ-017 review F2: may this text reach `dispatchUnmatchedText`? The early
 * opt-out check (before the WONB-007 opt-in prompt) classifies only then, so
 * no model call is spent on text an earlier handler claims: the language
 * command, a contact-form submission, a booking confirm code, a receipt
 * amount, or any keyword route. Pure and conservative: text that only MIGHT
 * be claimed (a code-shaped token, a leading number) is skipped here, and if
 * it does reach the unmatched path the dispatcher still classifies it once.
 */
import { parseLanguageCommand } from '@/domain/services/parse-language-command'
import { extractConfirmCodeCandidates } from '@/domain/services/booking-confirm-code'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { resolveRoute } from './route-resolver'

export function mayReachUnmatchedText(message: KapsoMessage): boolean {
  if (message.type !== 'text' || message.flowResponse) return false
  const text = message.text ?? ''
  if (parseLanguageCommand(text)) return false
  if (extractConfirmCodeCandidates(text).length > 0) return false
  // handleReceiptConfirmation claims a positive leading number as the amount.
  if (parseFloat(text) > 0) return false
  return resolveRoute(text, message.type).route === 'unknown'
}
