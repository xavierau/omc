---
id: 2026-12-12-member-lifecycle-tracking
type: investigation
status: final
snapshot: origin/main 69bc4995 (read-only worktree)
method: 3 parallel read-only code audits (entry/consent/exit · engagement/redemption · tracking layer); STOP claim spot-checked by hand
---

# Member lifecycle: does it happen in-app, and can it be tracked?

## Verdict
- **Happens in-app: mostly yes.** Join (WhatsApp JOIN/QR, web /join/[slug], CSV import, partner API), consent, welcome, earn (receipt, generic POS, Eats365, stamps), campaigns, redeem (coupon, points reward, stamp reward), bookings, inbox, STOP, START/JOIN re-subscribe and delete are all implemented.
- **Not in the app:** tiers (none in the code or the PRD), lapse/churn detection, automated win-back, birthday triggers, member referral, single-member staff add, members created from booking or POS, a PDPO erasure workflow, and the multi-brand PRD (groups, cross-brand identity, points transfer: none built).
- **Trackable end to end: no.** The data is spread across about 10 stores. There is no per-member timeline, many transitions write no event, several stores are phone-keyed or mutable, and delete erases the history.

## Lifecycle matrix
| Stage | In app | Recorded | History | Staff can see |
|---|---|---|---|---|
| Acquire | 4 create paths | `members.joined_at`, `join` event (source whatsapp/web/partner_api), `consent_imported` for CSV | event append-only | joined_at only; no source on member |
| Attribution (channel/QR/campaign) | partial | not on member; `integration_events.source` pruned after 30 days if no partner | lost | none |
| Consent | yes | consent_records (grant = new row; revoke/pending→in = in-place) | partial | none for tenant staff |
| Welcome | yes | coupon + `join.coupon_code`; WhatsApp welcome bypasses recordOutboundSend | no delivery status | coupon list (welcome_offer shows as "promo") |
| Earn | yes | balance column only, no ledger; events best-effort, not atomic | incomplete log | balance, last 10 receipts, "visits" capped at 20 |
| Marketing received | yes | whatsapp_messages per send with timestamps; `campaign` event | per-row timestamps | last 20 outbound in the quality section; no campaign list per member; no clicks |
| Redeem | yes | coupons.redeemed_at (overwritten), coupon_redemptions append; no claim event, no staff actor, no campaign_id on event | partial | code/type/status |
| Bookings | yes | booking_requests current row; booking.* events have member_id NULL; confirm/decline/no-show/diner cancel emit nothing; deposit_events append-only | partial | booking list + stats |
| Conversations | yes | inbox phone-keyed, no member_id; 90d body / 12mo prune | partial | inbox → member badge; no link back |
| Segment | tags only | member_tags current state | none | tags |
| Lapse | query-time filter only | `last_visit_at` written by POS paths only | n/a | lapsed toggle on campaigns |
| Opt-out (STOP) | yes, marketing only (WAQ-015) | status overwrite, consent revoke, `unsubscribe` event with empty data | channel not recorded | badge + feed item |
| Re-subscribe | yes | new consent row; **no event** | partial | badge only |
| Delete | yes (demo-reset RPC 033) | nothing; erases events/coupons/receipts/pos; phone survives in consent, messages, bookings, inbox | erased | none |

## Gaps that block a one-member timeline
1. No API or UI filters `events` by member (`event-repository.ts:12-29`); the member panel reads no events.
2. Transitions that write no event: resubscribe, consent at join/prompt, STOP's revoke, unreachable set, tag changes, coupon issue/claim/expiry/rollback, receipt rejection, booking confirm/decline/no-show/diner cancel, deletion, `last_visit_at`.
3. Not member-keyed: all `booking.*` events (migrations 095/096), `whatsapp_error`, inbox, agent_messages, conversation_windows, inbound_classifications.
4. Mutable: `events` updated by 107 and deleted by 033; consent and message status are changed in place.
5. Best-effort emits swallow failures; `quality_recovery_pending` always fails the events CHECK (`dispatch-quality-action.ts:110-125`); `consent_expired` is never emitted.
6. No tenant lifecycle analytics (cohort, funnel, churn, opt-out trend) and no member/event export.

## Defects found along the way (not tracking)
- D1 Owner rule 2026-12-10 still broken: `status='unsubscribed'` hides the diner from the Eats365 member lookup and POS coupon redeem (`eats365-member-repository.ts:28`, migration 105:42-44), contradicting the STOP reply "points and rewards aren't affected".
- D2 Web join (`register-member-web.ts`) writes no consent → web members can't receive marketing and my-card is gated.
- D3 CSV import doesn't check for an existing opt_out (the DB guard 072 covers partner_api only), so an import can re-grant over a STOP (inferred). Import channel `none` still writes opted_in.
- D4 Points are awarded before the layout check; rejecting a flagged receipt doesn't claw points back or record an actor (`process-receipt.ts:59,63`).
- D5 `scan/redeem/route.ts:7-10,31` writes `/tmp/redeem-debug.log`.
- D6 Dashboard: "today" starts at UTC midnight (08:00 HKT); totalPointsIssued counts receipts only and likely hits the 1,000-row cap.
- D7 `last_visit_at` is POS-only, so for receipt/stamp-only tenants every member looks lapsed to winback audiences.
- D8 Meta 131050 (user stopped marketing inside WhatsApp) isn't mapped, so it's never recorded as an opt-out.
- D9 The 2026-12-10 note "STOP revokes all consent / gates my-card / JOIN never reactivates" is FIXED (WAQ-015; checked `member-handlers.ts:49-80`, `system-replies.ts:68`).
