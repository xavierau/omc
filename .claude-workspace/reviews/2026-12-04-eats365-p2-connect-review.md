---
id: reviews/2026-12-04-eats365-p2-connect-review
type: review
author: verifier
mode: re-review
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-04-eats365-dashboard-connect, threats/2026-12-04-eats365-dashboard-connect, plans/2026-12-04-eats365-dashboard-connect, artifacts/2026-12-04-eats365-p2-connect-dev-handoff, kanban:EATS-002]
range: f05fbad1..79151dfb
pr: 262
---

# Code Review: EATS-002 P2 slice 1, Eats365 connect card (PR #262)

## Summary

- Brief mode `re-review`, but no earlier review of EATS-002 exists (`reviews/` holds only the P1 reviews), so there were no prior findings to re-check. I reviewed the whole range f05fbad1..79151dfb for correctness and security against threat R1–R5, as the brief's objective asks. The deliverable name has no `-r<N>` suffix, which matches a first review.
- The brief's verdict set says CHANGES_REQUESTED; `review-protocol` calls the same verdict BLOCKED. Neither applies here.
- **Result: R1–R5 are implemented and tested. I found no blocking and no should-fix defects, plus 5 minor findings.** The minor findings are edges around routes this slice did not add (generic delete, inbound-secret rotation, settings), one rotate race, and one way to lose an unsaved key in the UI.
- How I checked:
  - Read every changed source file at 79151dfb, plus the pre-existing code they call or sit beside: repositories, guards, the P1 `authenticate.ts`/`key.ts`, migrations 020/069/104 and the sibling `[id]/*` routes.
  - In my own detached worktree at 79151dfb (scratchpad, `npm ci`), ran `npx vitest run src/application/eats365-crm src/app/api/dashboard/pos-integrations src/components/dashboard/integrations src/messages src/application/__tests__`. Result: 219 files passed, 2 skipped (DB-gated); 2071 tests passed, 49 skipped. Exit 0.
  - Read the dev's live-walk log `tests/evidence/2026-12-04-eats365-p2-connect/ac3-live-walk.log`. The R4 and R1 checks against real Postgres plus the P1 route are there.
  - Checked the committed evidence for secrets, since the repo is public:
    - No ≥40-hex string except two commit SHAs.
    - No JWT, service-role key or `Bearer` value.
    - Screenshots 01, 05 and 06 show the Key redacted.
    - All 9 PNGs were added once, in 16d15aad, so no unredacted version is in history.
- No DB writes were made by this review. I did not stop or call any process, and I did not touch integration 5db591fd.

## Threat mitigations (R-id → code → test)

| R | Verdict | Where | Proof |
|---|---|---|---|
| R1 | met | Admin gate: `eats365/route.ts:16`, `[id]/eats365/rotate-key/route.ts:16`, `[id]/eats365/status/route.ts:16` call `requireTenantAdmin` before any read or write. Generic create refuses eats365: `route.ts:31-36` refuses `provider === 'eats365'` and any `credentials`, and `configure-pos-integration.ts:39` hard-codes `credentials: null`. Generic PATCH: `[id]/route.ts:52-57` refuses `credentials`/`status` on eats365 rows; `provider` is never patchable (`integration-validators.ts:3`). | Route tests (staff 403 ×3; generic POST eats365/credentials 400; PATCH credentials/status 400); live walk with admin and staff sessions |
| R1 (other writers) | none found | `pos_integrations` is written only through `pos-integration-repository.ts`. The callers are `configure-pos-integration.ts` (generic create/PATCH/delete, `rotateInboundSecret`) and `eats365-crm/connection.ts`. RLS on the table is service_role only (`020_pos_integration.sql:61-64`). No SQL function UPDATEs it. Only `createEats365Integration` inserts `provider: 'eats365'`; its callers are `connection.ts` and `scripts/eats365-crm-setup.ts`. | grep over `src`, `scripts`, `supabase/migrations` |
| R2 | met | The Key is only in the `connectEats365`/`rotateEats365Key` return values, which go out with `Cache-Control: no-store` (`eats365/route.ts:21`, `rotate-key/route.ts:20`); the client fetch also uses `cache: 'no-store'` (`eats365-client.ts:41`). The DTO adds only `keyLast4`/`keyRotatedAt`/`hostUrl` (`public-integration.ts:37-38`); `credentials` is never projected. Logs carry only `error.message` and the integration id. The audit stores last 4 only. In the UI, `useEats365Reveal.close` nulls the key (`eats365-key-reveal.tsx:75-80`) and the card keeps only last 4. | Route log-spy tests (`console.log/info/warn/error`); GET list/detail tests; live-walk app log has KEY1/KEY2 0 times, audit rows False/False |
| R3 | met | `findEats365` → `findPosIntegrationByIdForRestaurant` (id AND restaurant in the query), plus a provider check (`connection.ts:51-54`). The write is scoped by id AND restaurant (`pos-integration-repository.ts:72-77`). A foreign id gets 404 before any write. | connection.test R3 ×2; route tests 404; live walk "rotate/status restaurant B → 404, B unchanged" |
| R4 | met | Rotate is one UPDATE of the whole credentials document (`connection.ts:37`). P1 `authenticateEats365` re-reads the row on every call with no cache (`authenticate.ts:41-44`) and requires `status === 'active'` (`authenticate.ts:52`). | connection.test drives the real `authenticateEats365` over shared rows (old 401 / new ok / off 401 / on ok); live walk on real Postgres |
| R5 | met | Each connect, rotate and status change writes `integration_settings_audit` with `actor_user_id`, the field, and old/new values (last 4 or status) (`connection.ts:57-68`). A failed audit write is logged, not thrown (dev decision, recorded). | connection.test R5 ×3; live-walk audit rows with actor |
| Setup script | met | `scripts/eats365-crm-setup.ts:61` calls `createEats365Integration`, which now stores `eats365KeyCredentials(key)` (hash + last4 + rotated_at). | `create-integration.test.ts` |
| P1 endpoints unchanged | met | `git diff --stat f05fbad1 79151dfb` lists no file under `src/app/api/integrations/eats365/`, nor `authenticate.ts`, `key.ts` or `next.config.ts`. | diff |

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

None.

## 🟢 Minor (Optional)

### M1. A concurrent rotate can show an admin a key that is already dead
- **Where:** `src/application/eats365-crm/connection.ts:33-40`.
- **Problem:** rotate reads, then writes the whole credentials document unconditionally. With two rotates in flight, both admins get a one-time panel, and only the last writer's key works. The loser's audit row also has a stale `old_value`.
- **Risk:** the till breaks after the first admin enters a key the UI called valid. This needs two admins rotating the same integration within milliseconds. The dev listed it as accepted and untested.
- **Fix:** make the update conditional on the hash just read, e.g. add `.eq('credentials->>key_sha256', oldHash)` and `.select('id')`. When 0 rows come back, return 409 and no key.
- **How to show it fails:** call `rotateEats365Key` twice concurrently against a real DB. Both return keys, and only one authenticates.

### M2. Rotate returns a key even when its UPDATE matched no row
- **Where:** `connection.ts:37`, `pos-integration-repository.ts:66-79`.
- **Problem:** `updatePosIntegration` does not check the affected row count. If the integration is deleted between `findEats365` and the update, the route returns 200 with a key stored nowhere. The audit insert then fails its foreign key and is only logged.
- **Risk:** the admin sees a key that will never work. Low, because this needs a concurrent delete.
- **Fix:** do the same `.select('id')` as in M1 and return null (404) when no row was updated. One change fixes both M1 and M2.

### M3. The generic create form can unmount an unsaved Eats365 reveal panel
- **Where:** `src/components/dashboard/integrations/integration-list.tsx:162` and `:194`.
- **Problem:** `Eats365Connect` sits inside `IntegrationList`. While its one-time panel is open, the generic "Create" form on the same page is still active. Its success path calls `load()`, which sets `isLoading`, swaps the whole list for the loading paragraph, and unmounts the panel. The comment at `eats365-connect.tsx:77-78` guards against this only for the connect flow's own reload.
- **Risk:** the Eats365 integration exists, but its Key was never seen. The admin must notice and use "Replace key". This is recoverable, and spec AC-1's promise that the Key is shown once still holds.
- **How to show it fails:** Connect Eats365 → panel opens → type a name in the generic form → Create → the panel disappears.
- **Fix:** hide or disable the generic create form while `step === 'revealed'`, or make `load()` refresh without flipping `isLoading` when data is already shown.

### M4. The generic DELETE switches off an eats365 row with no audit, and erases its audit trail
- **Where:** `src/app/api/dashboard/pos-integrations/[id]/route.ts:70-81`; `supabase/migrations/069_integration_settings.sql:75` (`integration_id … ON DELETE CASCADE`).
- **Problem:** the spec keeps the generic admin delete (Explicitly Not Handled). Deleting an eats365 row has the same effect on the POS as switching it off (P1 answers 401), but writes no audit row. The cascade also deletes every R5 row (who connected it, who rotated, who switched it off).
- **Risk:** repudiation for the one path R5 does not cover. It is admin-only and same-restaurant, so there is no escalation.
- **Fix, if wanted:** refuse DELETE for `provider === 'eats365'` (switching off is the spec's alternative), or log the delete to a store with no cascade. See Open Question 1.

### M5. Inbound-secret rotation and settings PATCH still work on eats365 rows
- **Where:** `src/app/api/dashboard/pos-integrations/[id]/rotate-inbound-secret/route.ts:26`, audited only by `console.info` at `configure-pos-integration.ts:98`; `[id]/settings/route.ts:36`.
- **Problem:** the UI hides these cards for eats365 rows (spec AC-2), but the API still accepts them. An admin can mint a `webhook_secret` for the eats365 integration id. That secret authenticates the generic signed inbound endpoints (`verify-signature-v2.ts:119-123`) under the same id: a second credential beside the Eats365 Key, with no R5 audit row.
- **Risk:** not privilege escalation. These routes are admin-only and scoped to the restaurant, and an admin can already create a generic integration with the same inbound powers. The switch-off still governs it, because the inbound guard checks `status`. The gap is coherence and audit: "the Key is the eats365 row's credential" is not enforced server-side.
- **Fix, if wanted:** refuse both routes for eats365 rows with 400 `eats365_managed_field`, mirroring `[id]/route.ts:52-57`. See Open Question 2.

## ✅ Strengths

- R1 is closed at the right layer. The generic create use case no longer accepts `credentials` at all (`configure-pos-integration.ts:39`), so a future caller cannot reopen the gap from the route.
- Every eats365 lookup is scoped by restaurant AND provider, and the write itself is restaurant-scoped. A generic row of the same restaurant cannot be rotated (connection.test "non-eats365 … not found").
- The R4 tests run the real P1 `authenticateEats365` over the rows the dashboard writes, instead of asserting on mocks.
- Show-once is consistent end to end:
  - server responses carry `no-store`;
  - the client fetch uses `cache: 'no-store'`;
  - the panel's state is nulled on close;
  - the list reload is deferred until the panel closes;
  - the card keeps only last 4.
- The dev scanned evidence hygiene for a public repo and reported the near-miss on screenshot 06; I re-checked the committed files independently.

## Open Questions

1. M4: should eats365 rows refuse generic DELETE (switching off is the spec's alternative), or is the audit-trail cascade accepted? The spec's "delete stays the generic admin delete" suggests acceptance, but R5's repudiation goal argues the other way.
2. M5: should `rotate-inbound-secret` and settings PATCH refuse eats365 rows, so the Key is the row's only credential and every credential change is audited? Neither is a security escalation today.
3. Spec OQ-1 to OQ-3 (where the restaurant enters the SID/Key, whether Eats365 appends paths to the host URL, one Sid per outlet) are still open. The help text is generic, as the dev recorded.

## Verdict: APPROVED

No 🔴 or 🟡 findings. M1–M5 are optional. M1 and M2 share one small fix (a conditional UPDATE with a row-count check). M4 and M5 need a main-thread call (Open Questions 1–2), not a dev round.

## Next Steps

- Main thread: decide Open Questions 1–2. If either becomes a fix, batch it with M1/M2 (and M3 if wanted) into one `dev` item on this branch.
- Retarget PR #262 to `develop` once #259 merges (per the dev handoff).
