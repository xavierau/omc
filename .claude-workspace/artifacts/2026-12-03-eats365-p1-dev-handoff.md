---
id: artifacts/2026-12-03-eats365-p1-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-03
status: active
item: EATS-001
state: done
brief: inline (EATS-001 P1 brief-v1, main 2026-12-03)
base: 88edd42e
head: __HEAD__
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-03T07:06Z}
next: {owner: main, action: "/code-review migration 104 + coupons.ts/transactions.ts (money paths); owner runs the Eats365 test center (spec AC-12)"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, plans/2026-12-03-eats365-crm-p1, artifacts/2026-12-03-eats365-p1-impl, tests/evidence/2026-12-03-eats365-p1]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-03-eats365-p1/ac1-vitest.log (66 pass + 13 DB skipped), ac1-vitest-with-db.log (79/79, RUN_DB_TESTS=1 PGPORT=55622), ac1-red-by-mutation.log (10 mutations, each red)"}
  AC-2: {result: pass, evidence: "tests/evidence/2026-12-03-eats365-p1/ac2-tsc.log (heavy lock, tsc exit=0)"}
  AC-3: {result: pass, evidence: "tests/evidence/2026-12-03-eats365-p1/ac3-full-vitest.log"}
  AC-4: {result: pass, evidence: "tests/evidence/2026-12-03-eats365-p1/ac4-setup-local.log (SID logged, Key redacted, only key_sha256 stored, coupons I II III IV IX); ac4-setup-refusal.log (non-local URL exit 2, row counts unchanged)"}
  AC-5: {result: pass, evidence: "tests/evidence/2026-12-03-eats365-p1/ac5-tunnel-e2e.log (40/40 through https://omc-eats365-dev.activedevelopment.cloud, bare paths and /api/integrations/eats365 prefix); ac5-logs-and-hosts.log (0 key / 0 full-phone occurrences in app log; /coupon/<code> page 200 on other hosts)"}
  AC-6: {result: pass, evidence: "~/Code/.claude/rules/cloudflare.md Change log 2026-12-03 omc-eats365-dev (tunnel 7b2478e9-8bd1-4d8f-9947-895fe383a14c, DNS 71a8c8f9d6ef6373455ee486214dd409, ingress, GET-before path, rollback); ~/.config/omc-eats365-tunnel dir 700, files 600"}
  AC-7: {result: pass, evidence: "PR __PR__ into develop; rtk proxy git ls-remote SHA = HEAD; body maps R1-R13 to tests"}
decisions:
  - "Redeem, rollback, close and void/refund are plpgsql RPCs (service_role only) — conditional consume and the refund cap need row locks PostgREST cannot express; close in an RPC so the sale row and points commit together [impl note]"
  - "idx_coupon_redemptions_coupon_member made partial on rolled_back_at IS NULL — otherwise a rolled-back coupon can never be redeemed again (spec AC-7)"
  - "Rolled-back redemptions excluded from hasRedeemed, redemption count and monthly billing count; campaign redeemed_count decremented on rollback"
  - "Void of an unknown order is not recorded (a later close stays voidable); refund of an unknown order recorded with 0 points"
  - "accumulated_points = current point balance (no lifetime total stored, spec OQ-4)"
  - "Setup --phone has no default so no plausible real number sits in the public repo"
  - "Reused the idle shared local Supabase stack whatsapp-crm-w4 (DB 55622 / API 55621) instead of starting another; keys minted from its own JWT secret into ~/.config/omc-eats365-tunnel/local-supabase.env (600)"
failed:
  - tried: "Supabase demo anon/service JWTs against the w4 stack"
    why: "PGRST301: that stack's JWT secret is a JWKS, not the demo secret"
    evidence: "transcript"
    replaced_by: "HS256 keys minted from the stack's own oct key"
invariants:
  - "The plaintext Key is stored nowhere: pos_integrations.credentials holds only key_sha256"
  - "Tunnel ingress passes only ^/(api/integrations/eats365/|member/query$|transaction/(close|void|refund)$|coupon/(redeem|rollback)$); everything else 404 at the tunnel"
  - "EATS365_CRM_HOSTS rewrites are baked at next build; P2 prod must set it at build time"
  - "provider eats365 has no outbound POS events (pos-event-listener eats365: [])"
unverified:
  - "The real Eats365 test center has not called the endpoints yet — owner runs it (spec AC-12) with a fresh SID + Key from scripts/eats365-crm-setup.ts"
  - "Migration 104 not applied to DEV or PROD Supabase (R12; P2 work)"
review_focus:
  - "supabase/migrations/104_eats365_crm.sql eats365_redeem_coupon / eats365_rollback_coupon / eats365_reverse_points: locking order, replay vs token_mismatch, refund cap"
  - "src/infrastructure/supabase/repositories/coupon-redemption-repository.ts: rolled_back_at filter changes billing counts"
  - "src/app/api/integrations/eats365/handler.ts: auth before body, 64 KB cap, error bodies"
scope_drift: []
in_flight: []
next_step: "Run /code-review on the PR's money paths, then have the owner start scripts/eats365-dev-app.sh and scripts/eats365-dev-tunnel.sh and run the Eats365 test center."
---

## Process notes

- One whole-project `npx tsc --noEmit` ran early in the work without the heavy lock (slip); the AC-2 run of record is under the lock.
- The evidence integration (SID d357a2d2-4ef7-40cf-a4fe-fc37494063e4) was set inactive and its Key deleted after AC-5; the owner mints a new SID + Key with the setup script for the test center.
- The app and the tunnel are stopped; the hostname answers 530 until `scripts/eats365-dev-tunnel.sh` runs.
- Untracked `AGENTS.md` in the worktree is not from this work and was left out of the commit.
