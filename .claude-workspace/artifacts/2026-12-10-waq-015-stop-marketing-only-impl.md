---
id: artifacts/2026-12-10-waq-015-stop-marketing-only-impl
type: artifact
author: dev
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
related: [tests/evidence/2026-12-10-waq-015]
---
# WAQ-015 impl: STOP opts out of marketing only, START/JOIN turn it back on

Stage: POC (`WT_STAGE=poc`). Base f403aa3f, branch `fix/waq-015-stop-marketing-only`. No migration, no schema change.

## Files Changed
| file | purpose |
|---|---|
| `src/domain/services/command-keywords.ts` | `START` route: `START`, `訂閱`, `重新訂閱` (exact match) |
| `src/app/api/webhooks/whatsapp/handlers.ts` | `case 'START'` → `handleResubscribe` (not feature-gated) |
| `src/app/api/webhooks/whatsapp/member-handlers.ts` | STOP revokes `category: 'marketing'` only; new `handleResubscribe` |
| `src/application/resubscribe-marketing.ts` | use case: marketing consent opted_in, then status unsubscribed → active; idempotent |
| `src/infrastructure/supabase/repositories/member-repository.ts` | `findMemberStatus` (strict), `reactivateMember` (guarded update, tenant-scoped) |
| `src/app/api/webhooks/whatsapp/join-and-image-handlers.ts` | existing member + status `unsubscribed` → `resubscribeMarketing` |
| `src/app/api/webhooks/whatsapp/join-consent.ts` | `JOIN_KEYWORD_CONSENT_SOURCE` constant (same value) |
| `src/app/api/webhooks/whatsapp/my-card-handler.ts` | latest marketing row `opted_out` → card, no opt-in prompt |
| `src/app/api/webhooks/whatsapp/system-replies.ts` | new STOP copy; `resubscribed`, `alreadySubscribed` |
| `src/app/api/webhooks/whatsapp/fallback-menu.ts` | HELP STOP line: "Stop promotions" / "停止接收推廣訊息" |

## Key Decisions
- **START with a pending marketing row** flips that row to `opted_in` (`upgradeToOptedIn`) instead of inserting a second one. The partial unique index would refuse the insert anyway, and the keyword is the explicit yes the pending prompt was waiting for.
- **"Already receiving"** means status is `active` and marketing is `opted_in`. An active member with no marketing row (an import, say) who sends START gets a grant and the success reply.
- **JOIN reactivation** is gated in the handler on `status === 'unsubscribed'`. An active member's JOIN does no extra work (there is a test for it). The use case runs only for diners who said STOP.
- **Consent first, then status**: a crash between the two is repaired by the retry, because the use case is not "already active" until both hold.
- Errors propagate, as in JOIN: the webhook returns 500 and the provider retries.
- **CARD** looks for opted_out with `findLatestConsentByCategory`. `checkMarketingConsent` can't see opted_out rows: `findActiveConsent` filters to opted_in and pending.
- No `consent_granted` event on START (not asked); the `consent_records` row is the audit trail.

## Tests
- New or changed: command-keywords (+7), route-resolver (+3), system-replies (copy, +4), fallback-menu (copy), my-card-handler (+1), handlers (STOP rewritten as marketing-only plus POINTS after STOP; +6 START; +3 JOIN), resubscribe-marketing (8, with an in-memory fake that enforces the unique rule), member-repository-status (6).
- Gate: `tsc --noEmit` exit 0; eslint on touched files exit 0; full vitest 844 files and 10,044 tests passed, 0 failed.
- AC-6 walk on real Postgres 17, PostgREST and storage: `tests/evidence/2026-12-10-waq-015/walk.log`.

## Deferred / seen, not changed
- `maybePromptOptin` (WONB-007) still prompts on a free-text inbound from a diner who said STOP. `findActiveConsent` never returns opted_out rows, so `shouldPromptOptin`'s `opted_out` skip can never fire. The fix belongs in `src/application/prompt-marketing-optin.ts`, which is outside this item's files.
- The walk's JOIN step sent the WONB-020 welcome coupon, because the seeded member had no join event. That is existing behaviour and unrelated to this change.

## Review Hand-off
- `reactivateMember` uses `.update(..., { count: 'exact' })`, the same pattern as the `upgradeToOptedIn` fix.
- STOP still writes `members.status` through the handler's direct Supabase call (unchanged style).
