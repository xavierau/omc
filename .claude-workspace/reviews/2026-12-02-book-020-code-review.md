---
id: reviews/2026-12-02-book-020-code-review
type: review
author: dev
created: 2026-12-02
status: active
item: BOOK-020
range: c2e6907c..0f417e73 (reviewed before the rebase; the same commits are now d5f0fb10, c5985c17, 1fa09b37 on develop b7d55add)
tool: /code-review high (forked skill, 10 findings after dedup; main's rulings on each applied)
refs: [artifacts/2026-12-02-book-020-special-date-overrides-impl, artifacts/2026-12-02-book-020-handoff]
---

# BOOK-020 code review: dispositions

Review of the money path (deposit by date, R80–R84) with `/code-review high`.
- It returned 4 findings marked important and 6 marked nit.
- Main ruled on each.
- All 10 are fixed, each with a test.
- Two are done a different way than the ruling says (F6, F7), with the reason given in their rows.
- Commits:
  - first round: `5a287f07`
  - rulings round: the `fix: BOOK-020 review rulings …` commit after the develop merge

| # | sev | finding | ruling | disposition |
|---|---|---|---|---|
| F1 | important | `booking-skill.ts` `asData`: nested delimiters (`END_RESTAURANT_PROVIDED_NOTE>><<<>`) rebuild the close marker after one-pass removal (R83). | Strip every `<` `>` or loop; test with that payload. | **Fixed.** Every `<` and `>` is stripped from note text in the prompt block; the /b and PAP text is unchanged. Test: `agent-booking-special-date.test.ts` "review F1" uses the reviewer's payload. Exactly one open marker and one close marker remain, and the text stays inside them. |
| F2 | important | A change request can dodge a special date's deposit (R80). | In propose/confirm change, and in any other channel that moves a date: if the new date's rule charges this party and the booking has no deposit, refuse the change in chat like `DEPOSIT_NOT_CHANGEABLE`. Staff edits stay as they are. | **Fixed as ruled.** `changeNeedsDeposit` returns `deposit_due` when the date changes and the new date's own rule charges this party. `depositBlocksChange` has already refused any live deposit by then, and a lapsed deposit counts as none. The guest-facing text tells the diner the restaurant staff will help and offers handoff; no change request is filed. It is checked at propose and again at confirm. Same-date changes stay as BOOK-014 had them. Other channels: PAP has no reschedule route (GET only on `bookings/[id]`), and /b has none. Tests: "review F2/R80" (normal day → deposit date; rule switched on between propose and confirm) and "ruling F2" (both dates charge, still refused; a same-date time change goes through). |
| F3 | important | openapi rules text stated the widest date party as the normal max. | Give the summary the normal max and the schema its own bound; test both strings. | **Fixed.** `AgentOpenApiInput.partyBound` is the `party_size` bound, and `maxPartySize` is the normal max in the rules text. Test (`special-date-pap.test.ts`): the text says "days ahead, up to 4 people." and not "up to 6", while the schema maximum is 6. |
| F4 | important | "No deposit" could keep `fromPartySize: 0`, and the error showed on no visible field. | Reset to valid defaults; show any `deposit.*` error on the deposit line. | **Fixed.** `withDepositKind('off')` keeps only values the save accepts (else amount 0, from 1). `depositLineError` puts any `deposit` / `deposit.*` error of the date on the deposit line unless a visible field already shows it. Tests: UI test "review F4" (reset) and "no deposit error is ever hidden". Walk: zh-HK and en at 1280: cleared "from party size", picked No deposit, saved; then back to Deposit $200/guest from 1, saved (`08-settings-no-deposit-*`). |
| F5 | nit | On /b a party too large for the date still offered "Pay deposit … and send" for a time picked earlier. | SummaryBar gets null; submit disabled or time cleared; never offers to pay. | **Fixed.** In that state the bar gets no plan and `missing='party'`, so the button reads "Choose party size" / 請選擇人數 and is disabled. The deposit line is hidden. Tests: `booking-special-date.test.tsx` AC-4. Walk: zh-HK and en at 1280 and 390, 20:30 picked then party 8 → `{"disabled":true,"text":"請選擇人數"}`, no deposit line. |
| F6 | nit | `widestPartyMax` counted dates past the booking window. | Count only dates on or before `windowEnd`. | **Fixed for the diner channels** (/b party picker, PAP availability query, openapi bound) through `{ window: true }`. **Departure:** the staff hard cap still counts every later date. Staff booking has no window (`staff-booking-rules` / `create-staff-booking` never read `windowEnd`), so a window cap would refuse a staff booking for a 40-person Christmas three months out that the date allows. Test: `special-date-settings.test.ts` helpers (window: 10, staff: 40). |
| F7 | nit | Rows keyed by index, so after a row above was removed the next row inherited its "More settings" state. | Key by date with the index as fallback. | **Fixed differently (departure).** The date input is controlled, so a date key changes on every keystroke in that field (Chrome fires change as each segment forms a valid date). That would remount the row and drop focus mid-entry. Rows keep index keys instead. `moreOpenFor` resets the state when a different date takes the index: closed, or open on its own errors. Test: UI test "review F7" (pure function; the repo has no DOM test environment). Not walked. |
| F8 | nit | `above_meal` was reported under the blank per-slot when only per-meal was set. | Put it on `limits.perMeal`. | **Fixed.** Test: route test "date per-meal below the normal per-slot". |
| F9 | nit | Dead exports `SPECIAL_OVERRIDE_FIELDS` / `OVERRIDE_FIELDS`, `noteTextOn`. | Remove. | **Fixed.** Removed; the resolver test reads `settingsOn(...).note`. |
| F10 | nit | Kanban not updated. | Add BOOK-020 with workspace_artifacts and the PR. | **Done:** BOOK-020 is in review, with its artifacts and PR #256. |
| extra | convention | `fix:` commit without a `debugging_journals/` entry. | Not needed: a review fix to unreleased code on this branch; this record covers it. | **None needed** (main's ruling). |

## Checked by hand
- Deposit availability is decided in one place.
  - The channels read the account through BOOK-021's gated account reader (`depositGatedAccounts`). An off restaurant reads as having no account, so `isChargeable` is false and every date rule is inert.
  - BOOK-021 put its switch at the account reader, not inside `isChargeable` itself. There is still no second availability check.
- R81: the amount is a snapshot on the deposit row and on the Checkout session; nothing re-reads a rule for an existing deposit.
- R79 with special dates (added at the develop merge): with the switch off, a PUT never stores a date's deposit (the stored one is kept), and the page, GET and PUT response show none. Tests: route "BOOK-021 × BOOK-020 (R79)".
