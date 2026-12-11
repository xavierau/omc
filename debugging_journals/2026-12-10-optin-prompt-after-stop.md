# 2026-12-10 — Marketing opt-in prompt sent to diners who said STOP (WAQ-016)

## Problem
A diner who replied STOP (or 退訂 / 停止) and then sent any free-text message ("你好") got the
marketing opt-in confirmation template again, along with a new `pending` marketing consent row. Owner rule
(2026-12-10): STOP opts out of marketing only, and asking again straight after a STOP is nagging and a
compliance risk. WAQ-015 (PR #276) found this but left it alone, because the file was outside that item's scope.

## Root cause
`promptMarketingOptin` → `evaluateGate` (src/application/prompt-marketing-optin.ts) passed
`findActiveConsent({ category: 'marketing' })` into `shouldPromptOptin`. `findActiveConsent` filters
`status IN ('opted_in','pending')`. STOP (`revokeConsent`) moves every active marketing row to `opted_out`,
so after a STOP the lookup returns `null`. The domain gate's `if (consent?.status === 'opted_out') return
skip('opted_out')` could never fire, and a `null` consent with no recent pending row means "prompt".

The domain field was named `activeMarketingConsent`, but the gate also checked it for `opted_out`. The name
and the check disagreed, and the wiring followed the name. Tests hid it: the route integration test's
"member opted_out" case mocked `findActiveConsent` to return an opted_out row, which the real query can never
do. That test passed against a fake and never against the real query.

## Fix
- `evaluateGate` now reads `findLatestConsentByCategory` (the latest marketing row, any status). The WAQ-015
  CARD path (`my-card-handler.ts` `saidStopToMarketing`) already used it, so both callers of
  `promptMarketingOptin` now see the STOP the same way.
- `ShouldPromptInput.activeMarketingConsent` was renamed to `latestMarketingConsent`, so the name matches what
  the gate needs.
- Unchanged: no consent record → prompt; pending captured within 7 days → `recent_pending`; pending older than
  the cooldown → prompt; START (latest row `opted_in`, strong) → `has_strong_consent`.
- Tests: new cases in `src/application/__tests__/prompt-marketing-optin.test.ts` (opted_out → skip, START →
  has_strong_consent, stale pending → prompt), red on 979c9fca. The integration test's opted_out case now
  returns the row from the latest-record lookup, with `findActiveConsent` → null, the way the real queries behave.
- Local walk on real Postgres/PostgREST: `.claude-workspace/tests/evidence/2026-12-10-waq-016/`
  (`walk.log`; `walk-base.log` reproduces the bug with the base gate files; `walk-refix.log` shows it fixed).

## Prevention
- A gate that checks for a status must be fed by a query that can return that status. When a domain
  input is named "active…" but is checked for a non-active status, treat it as a bug.
- A mock must not return a row the real repository function cannot return (here: an opted_out row from an
  active-only lookup). Where a status filter matters, prefer a real-DB walk or a schema-contract test.
