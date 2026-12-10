# 2026-12-10 — STOP withdrew every consent and nothing could undo it (WAQ-015)

## Problem
Owner rule 2026-12-10: unsubscribe applies to marketing messages only, and the diner stays a member. The code did more than that:
- A WhatsApp STOP / 退訂 / 停止 called `revokeConsent` with no category. That flips every active consent row to `opted_out`: marketing, utility and authentication. Partner integrations read utility consent through `build-outbound-payload`.
- The reply said "You've been unsubscribed. Reply JOIN anytime to re-join.", as if the diner had left the programme.
- CARD / 我的會員碼 from a diner who had said STOP sent the marketing opt-in prompt instead of the member card. `checkMarketingConsent` sees no active row and treats the diner like someone who never opted in.
- Nothing restored campaign eligibility. JOIN re-granted marketing consent but never set `members.status` back to `active`. Every campaign path filters on that status (`execute-campaign.ts`, `active_members_*` RPCs), so a returning diner stayed excluded for good.

Prod impact: none yet. A read-only check on 2026-12-10 found 0 unsubscribed members and 0 `opted_out` consent rows on every tenant.

## Root cause
WAQ-005 treated STOP as leaving the programme. It modelled STOP as "revoke all" and added no path back except JOIN. JOIN only took care of consent, because its job had been sign-up, not reactivation. `members.status = 'unsubscribed'` was the only campaign gate, and only STOP ever wrote it.

## Fix (branch `fix/waq-015-stop-marketing-only`)
- **STOP** revokes only `category: 'marketing'`, keeps `members.status = 'unsubscribed'` (it now means "opted out of marketing") and emits `unsubscribe`. The new reply says promotions stop, points and rewards are unaffected, and START turns them back on.
- **START / 訂閱 / 重新訂閱** is a new exact-match keyword route and is not feature-gated. It runs `resubscribeMarketing` (`src/application/resubscribe-marketing.ts`), which works in two steps:
  1. It makes marketing consent `opted_in`: a new strong row sourced `whatsapp_start_keyword` with the inbound wamid, or a pending row flipped to `opted_in`.
  2. Then it flips status `unsubscribed → active` with a guarded update.

  A repeat writes nothing and answers "already receiving". A non-member gets the non-member reply.
- **JOIN** from an existing member whose status is `unsubscribed` calls the same use case. `member-create-repository` is unchanged: POS, integration and import creates never reactivate (OD-2(b)).
- **CARD** sends the card without the opt-in prompt when the latest marketing consent row is `opted_out`.
- **HELP** now reads "STOP / 退訂 — Stop promotions" (en) and "停止接收推廣訊息" (zh).

## Prevention
- Unit tests pin the category: STOP must call `revokeConsent` with `category: 'marketing'`, and a test fails if utility is included.
- A walk on real Postgres and PostgREST (`.claude-workspace/tests/evidence/2026-12-10-waq-015/walk.log`) shows the utility row untouched through STOP → START → STOP → 重新訂閱 → 退訂 → JOIN.
- Rule of thumb: a status that gates sends needs a written way back for the user who set it, in the same change that adds the way in.
