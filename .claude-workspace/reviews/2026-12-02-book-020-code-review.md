---
id: reviews/2026-12-02-book-020-code-review
type: review
author: dev
created: 2026-12-02
status: active
item: BOOK-020
range: c2e6907c..0f417e73 (reviewed before the rebase; after it the same commits are d5f0fb10, c5985c17, 1fa09b37 on develop b7d55add)
tool: /code-review high (forked skill, 10 findings after dedup; the fork's report was read in full)
refs: [artifacts/2026-12-02-book-020-special-date-overrides-impl, artifacts/2026-12-02-book-020-handoff]
---

# BOOK-020 code review: dispositions

Review of the money path (deposit by date, R80–R84) with `/code-review high` on `c2e6907c..HEAD`.
It returned 4 findings marked important and 6 marked nit. 9 were fixed in the review-fix commit
(see the PR), each with a test except F7. F10 is done in this branch. One convention gap the
reviewer listed after its cap is at the end.

| # | sev | file | finding | disposition |
|---|---|---|---|---|
| F1 | important | `src/application/agent/skills/booking-skill.ts:96` | A note could forge the closing delimiter: removing `<<<` in one pass joined `>>` and `>` into `>>>` (R83). | **Fixed.** `asData` now strips every `<` and `>` from note text in the prompt. The /b and PAP text is unchanged. Test: `agent-booking-special-date.test.ts` "review F1": exactly one open delimiter and one close delimiter, and the forged text stays inside. |
| F2 | important | `src/application/agent/agent-booking-change-tools.ts:165` | A diner could book a normal day and then ask the AI to move it onto the special date, which skipped the date's deposit. | **Fixed (real, R80).** `changeNeedsDeposit(call, fromDate, to)` refuses with `deposit_due` (the staff-help text, like `deposit_booking`) when the new date's rule charges this party and the old date's rule did not. It is checked at propose and again at confirm. It is narrowed on purpose: a change within one rule (BOOK-014, e.g. a lapsed deposit or a party size change on the same day) is unchanged, so `agent-booking-deposit.test.ts` passes as before. Test: "review F2/R80": refused onto the date; a normal→normal move goes through; a rule switched on between propose and confirm is refused at confirm, and nothing is filed or charged. |
| F3 | important | `src/application/booking/agent-booking-settings.ts:191` | openapi stated the widest date party as the normal "Booking rules: … up to N". | **Fixed.** `AgentOpenApiInput.partyBound` (new, optional) is only the `party_size` schema bound. `maxPartySize` stays the normal max for the rules text. Test: `special-date-pap.test.ts` openapi: "days ahead, up to 4 people." with the schema max 6. |
| F4 | important | `special-date-overrides.tsx:160` | After a cleared "from party size", "No deposit" kept `fromPartySize: 0`. The save was refused and the error showed on no visible field. | **Fixed both ways.** `withDepositKind('off')` keeps only values the save accepts (else amount 0, from 1). While the fields are hidden, the deposit error line also shows `amount`/`fromPartySize` errors. Test: `booking-settings-special-date-ui.test.tsx` "review F4". |
| F5 | nit | `src/components/booking/booking-slot-form.tsx:128` | With a party too large for the date, the summary bar still offered "Pay deposit HK$X and send" for a time picked earlier. | **Fixed.** In that state the bar gets no plan and `missing='party'`, so the button reads "Choose party size" and is disabled. The deposit line was already hidden (c5985c17). Test: `booking-special-date.test.tsx` AC-4. |
| F6 | nit | `src/domain/services/special-date-settings.ts:102` | `widestPartyMax` counted special dates past the booking window. | **Fixed.** `{ window: true }` limits it to dates up to `windowEnd`, for /b, PAP availability and the openapi bound. The staff hard cap still counts every later date, because staff book beyond the window. Test: `special-date-settings.test.ts` helpers. |
| F7 | nit | `src/components/dashboard/booking-settings/special-dates.tsx:65` | Rows are keyed by index, so after a row above was removed, the next row inherited its "More settings" open state. | **Fixed in the component**, not the key: keying by date would remount the row while its date is edited and lose focus. `SpecialDateOverrides` resets `open` when the date at its index changes (React's "adjust state on prop change"). **No test:** static render can't drive it, and it was not walked in a browser. |
| F8 | nit | `src/domain/value-objects/special-date-overrides-settings.ts:72` | When only per-meal was set, `above_meal` was reported under the blank per-slot field. | **Fixed.** The error now goes on the field the date set (`limits.perMeal` when per-slot is blank). Test: route test "date per-meal below the normal per-slot". |
| F9 | nit | `special-date-overrides-settings.ts:131`, `special-date-settings.ts:93` | Dead exports `SPECIAL_OVERRIDE_FIELDS` / `OVERRIDE_FIELDS` and `noteTextOn`. | **Fixed.** Removed. The resolver test reads `settingsOn(...).note`. |
| F10 | nit | `.claude/kanban.json` | Kanban not updated. | **Done** in this branch: BOOK-020 moved to review with its artifacts and PR. |
| extra | convention | commit c5985c17 (897704aa before the rebase) | A `fix:` commit with no `debugging_journals/` entry. | **Not done; passed to main.** `debugging_journals/` is outside this brief's `files_allowed`. The defect (More settings collapsing mid-edit) was found by the local walk before anything shipped. The cause and fix are in the commit message and the impl artifact's Evidence section. |

## Not found by the review, checked by hand
- Deposit availability is still decided only in `isChargeable`: there is no second check, `bookingPageDepositPlan`, `planFor` and the R52 settings guard all call it, and BOOK-021's env switch lands there.
- R81: the amount is a snapshot on the deposit row and the Checkout session; no code re-reads a rule for an existing deposit (tests in `special-date-bpage-staff.test.ts` and `special-date-pap.test.ts`).
