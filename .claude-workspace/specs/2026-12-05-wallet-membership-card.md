---
id: specs/2026-12-05-wallet-membership-card
type: spec
author: main
created: 2026-12-05
status: draft — awaiting management go
supersedes: null
superseded_by: null
related: [kanban:WAL-001, kanban:WAL-002, kanban:WAL-003, kanban:WAL-004, kanban:WAL-005, kanban:WAL-006, kanban:WAL-007, kanban:WAL-008, kanban:WAL-009, specs/2026-06-07-stamp-collection-campaign, docs/prd/multi-brand-loyalty-system.md]
---

# PRD: Wallet membership card (Apple Wallet + Google Wallet)

Epic `wallet_membership_card` in `.claude/kanban.json` (WAL-001…WAL-009). Not scheduled: build starts only after
management confirms the decisions in §Decisions for management.

## Problem Statement

Today a diner's membership card is a QR image (`LOYALTY:<token>`) that the WhatsApp reply 「我的會員碼」 sends into the chat
(`src/app/api/webhooks/whatsapp/my-card-handler.ts`). To show it at the counter the diner has to open WhatsApp, find the
restaurant's chat and scroll back, or type the keyword again. There's no place where the diner can see their stamps or
points without asking for them.

OhMyClient is the membership platform for many small and mid-sized restaurants and chains. Each one has its own brand,
and some owners run several brands that may share one membership. Each of these should be able to offer its own
membership card that a diner keeps in the phone's wallet, next to their other cards. The card shows the restaurant's brand,
the member QR and the current balance, with no app to install.

The owner's ask (2026-12-05): "make our app download the virtual member card in iPhone … we are a platform … each of
them has their own membership card … they might want the membership can be shared among different brands' restaurants."

## Research summary (2026-12-05)

Sources were checked on 2026-12-05 and are listed under §Sources. The unverified items (Open Question 5) have to be
tested on a device before build.

**Apple Wallet**
- **Format:** a `storeCard` pass is Apple's format for loyalty cards. It carries a logo, a strip image, a QR code,
  up to 4 short fields on the front and any number of back fields. It is localised by `zh-Hant`/`en` folders, so the
  phone picks the language.
- **Distribution:** no native app is needed. Safari opens a `.pkpass` file served as `application/vnd.apple.pkpass`.
- **Account:** an Apple Developer Program **organisation** account costs US$99 (HK$788) a year. It needs the company's
  D-U-N-S number (free, up to about 7 business days), a company-domain email and a working public website. Only the
  Account Holder or an Admin can create the Pass Type ID and its certificate.
- **Live balance:** our server implements Apple's pass web-service endpoints (device register, list changed passes,
  fetch latest pass, unregister, log). To tell a device to fetch the new pass, we send an empty APNs push signed with
  the pass certificate. A `changeMessage` shows a lock-screen notice such as "Stamps: %@". Apple's design guidelines say
  never to use it for marketing.
- **Certificates:** if the signing certificate expires, passes already on phones keep working, but we can't issue or
  update any. If it is **revoked, every pass under it stops working properly**.
- **Licence constraint (decisive).** The Apple Developer Program License Agreement (Attachment 5 §1, Schedule 1
  updated 2026-10-29) lets a developer distribute passes "only so long as such distribution is under Your own
  trademark or brand, or if You reference a third party's trademark or brand … You represent and warrant that You
  have any necessary rights", and says "nor use Your Pass Type ID to sign a third party's pass". A Service Provider may
  act "solely on Your behalf" under a written agreement. **So one OhMyClient Pass Type ID signing passes that present
  as each restaurant's own card is not clearly allowed.** See Decision D1.
- **Libraries:** `passkit-generator` 3.7.0 (MIT, Node ≥14, maintained) builds and signs passes. `@parse/node-apn` 8.2.0
  (MIT, Node 20–26) sends APNs pushes.

**Google Wallet**
- **Hong Kong:** HK is on Google's full Wallet country list, and Octopus runs in Google Wallet in HK. Google publishes no
  per-country table for loyalty passes, so this needs a test with an HK account.
- **Data model:** one `LoyaltyClass` per programme (programme name, logo, hero image, background colour, localised names)
  and one `LoyaltyObject` per member (QR barcode, points balance, secondary balance). A "Save to Google Wallet" link is
  `pay.google.com/gp/v/save/<JWT>` (keep the JWT small, under about 1,800 characters).
- **Many merchants on one account:** Google allows one issuer account for many merchants. The aggregator clause requires
  written authorisation from each merchant, and Google can suspend the account at its discretion.
- **Cost and launch:** there is no fee in the Wallet API terms. New accounts start in demo mode with a "[TEST ONLY]"
  label, and publishing needs Google's review.
- **Updates:** we PATCH the object. Only point-balance changes trigger notifications, capped at 3 per pass per day.

**Samsung Wallet** is live in HK, but Samsung phones also run Google Wallet, so it is out of scope.

**Build vs buy**
- Vendors that issue per-member passes through an API include PassKit (platform fee US$39.50–249.50 a month plus about
  US$0.0005–0.045 per active pass, and it already integrates with Eats365), Pass2U (Taipei, about US$39 a month for
  2,000 active passes), Passcreator and PassNinja.
- PassKit still requires **our own** Apple certificate, so buying doesn't solve D1. Every vendor also holds the update
  service, so leaving one means re-issuing every pass.

**Competitors**
- Eber, a loyalty app listed on the Eats365 marketplace in HK, offers member cards in Apple Wallet and Google Wallet.
- Our 2026-06-07 competitive analysis lists Loopy Loyalty and JuicySuite as wallet-native.

## What the code has today (develop @ 24cd6516)

- **Members:** one member row per diner per restaurant (`UNIQUE(restaurant_id, phone)`). It holds `points_balance` and a
  32-hex `loyalty_token`, which **never rotates and can't be revoked** (plan R-TOKEN, stamp build plan).
- **The card QR today:** the my-card QR is uploaded to the **public** `coupon-qr` bucket at a permanent URL that contains the token.
- **Stamps:** `member_stamp_cards.stamps_count` per `stamp_campaigns`, with one active campaign per restaurant.
- **Paths that change the balance:**
  - points: receipt AI, POS sale and refund, INT-001 partner API, reward redemption (`adjust_member_points`);
  - stamps: scan, by-member scan, reverse, card completion, campaign end;
  - Eats365 (on branches, not yet on develop).
- **Gaps in balance-change events:**
  - the stamp RPCs write `events` rows without dispatching them;
  - a POS refund emits only `pos_refund`;
  - there is no single "balance changed" signal.
- **Branding:** `restaurants.name` (one name, not bilingual) and `logo_url` (public `tenant-assets`). There are **no
  brand colours, cover image, address or bilingual name**.
- **Member pages:** no member-facing balance or card page exists. Member pages authenticate by a value in the URL
  (coupon code, booking token).
- **Infrastructure:**
  - no APNs or HTTP/2 push client;
  - prod is a small shared Forge VM;
  - BullMQ worker on a shared Redis;
  - the next-intl locale is fixed per process.
- **Multi-brand:** groups, brands and shared programmes are **not built**. MBL-001…025 are all in the backlog.

## Decisions for management

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | **Whose Apple account signs the passes** (licence, above) | (a) One OhMyClient Pass Type ID. The pass is presented as an OhMyClient membership card that names the restaurant as a referenced brand, and each tenant signs a brand-use authorisation. (b) Each restaurant or group enrolls its own Apple Developer account, and OhMyClient runs it as their written Service Provider. (c) Both: (a) by default, (b) as a premium option for chains that want the card fully under their own name. | **(c)**, but only after a lawyer reads Attachment 5. Most SMB tenants won't get a D-U-N-S number and a US$99/year account, so (b) alone kills adoption. (a) alone carries the licence ambiguity and one shared revocation risk. |
| D2 | **Build or buy** | Build (`passkit-generator` + our own web service + APNs, Google REST) vs a vendor (PassKit, Pass2U) | **Build.** The vendors still need our Apple certificate, charge per pass, and lock us in, because leaving means re-issuing every pass. The parts we would build are small and well documented. Fall back to a vendor only if D1 forces per-tenant certificates at a scale we can't run. |
| D3 | **Google Wallet in the same release** | Apple first, then Google; or both together | **Both in the first slice.** It is one shared card page with two buttons and many HK diners use Android. Gate the Google part on a demo-mode test with an HK account. |
| D4 | **Commercial packaging** | Included in every plan, or a paid add-on | Open: management. Running costs are about US$99 a year plus server time, so it doesn't need to be priced at cost. |
| D5 | **Start the Apple organisation enrollment now** | Now, or after the go | **Now.** The D-U-N-S number and Apple's checks are the longest lead time, and enrolling commits us to nothing. |

## Product Context

(The repo has no `PRODUCT.md`.)
- **Primary user:** an HK diner, aged 20–50, who eats out 3–5 times a week and holds 5–15 restaurant memberships. They
  use WhatsApp daily and are standing at a counter, wanting to show their card quickly.
- **Secondary user:** the restaurant owner who wants a branded card without building an app.
- **What it makes possible:** a branded membership card in Apple Wallet or Google Wallet for every OhMyClient tenant,
  added from a WhatsApp link, with no app and the balance kept current.
- **Durable constraints:**
  - Bilingual zh-HK and en.
  - Each tenant's identity comes first, within D1.
  - No marketing through wallet notifications.
  - The member's phone number never appears on the card.
- **Platform:** iOS (Safari) and Android (Chrome / Google Wallet). Desktop falls back to showing the QR on the page.

## User Stories

Phase 1 is the first slice to build. Phases 2–4 are recorded so the epic is costed; their AC are refined when each
phase is scheduled.

### Story 1: Phase 1, add my card to my phone wallet (WAL-002, WAL-003)
> "make our app download the virtual member card in iPhone" · "each of them has their own membership card"

- **AC-1:**
  - **Given** an opted-in member of a tenant with wallet cards enabled,
  - **when** they send 「我的會員碼」 (or any MY_CARD keyword),
  - **then** the reply still carries the QR image and also carries a link to that tenant's card page for this member.
- **AC-2:**
  - **Given** the card page is opened on an iPhone,
  - **when** the member taps "Add to Apple Wallet",
  - **then** Safari offers a `storeCard` pass with:
    - the tenant's name and logo;
    - the QR `LOYALTY:<token>`, unchanged, so the existing staff scan works;
    - the current stamps (`n / required`) and points at the moment of download;
    - both zh-Hant and en text;
    - back fields with the tenant's name and contact, plus the platform terms link.
- **AC-3:**
  - **Given** the card page is opened on Android,
  - **when** the member taps "Save to Google Wallet",
  - **then** Google Wallet saves a loyalty pass that shows:
    - the tenant's programme name and logo;
    - the same QR value;
    - the balance at the moment of saving.
  - That pass belongs to the tenant's `LoyaltyClass`, and the member has one `LoyaltyObject` per tenant.
- **AC-4:** a diner who is a member of two tenants gets two separate cards, each with its own tenant's branding and its
  own QR. A pass for tenant A never shows tenant B's name, logo or token.
- **AC-5:**
  - the card-page link uses its own random token that expires (default 24 h), not the loyalty token, and the pass file
    is served `no-store` and `noindex`;
  - an expired or unknown link shows the expired state and never shows a QR;
  - a member who isn't opted in, or a tenant with the feature off, gets no link (the existing opt-in flow runs instead).

### Story 2: Phase 2, the card stays current (WAL-004)
> "virtual member card", which only works as a card if its balance is right

- **AC-6:** within 5 minutes of any balance change, a pass that is on a device shows the new stamps and points. This
  covers every path:
  - stamp scan, by-member scan, reversal, card completion, campaign end;
  - points from receipt AI, POS sale and refund, partner API, redemption;
  - Eats365 once merged.
  - Apple uses the web service plus an APNs push; Google uses PATCH.
- **AC-7:** a stamp or points increase shows one lock-screen notice ("Stamps: 5 / 8", "Points: 120"). Notices are never
  used for promotions, and Google's limit of 3 per pass per day is respected (anything over goes through as a silent update).
- **AC-8:** when a member unsubscribes or is deleted, or a tenant turns the feature off, their passes are marked void
  (Apple `voided`, Google `state`), and a voided pass's QR is refused at the scanner.

### Story 3: Phase 3, the tenant designs its card (WAL-005)
> "each may have their own brand and identity"

- **AC-9:**
  - **Given** an owner in Dashboard › Setup,
  - **when** they set the card colours, strip or hero image, card title (zh/en), the front fields shown (stamps,
    points, member since) and the back text,
  - **then** a preview shows the result, newly issued passes use the design, and existing passes update under AC-6.
  - Images are checked or resized to Apple's and Google's sizes. Defaults come from the logo and name, so a tenant who
    never opens the screen still gets a working card.

### Story 4: Phase 4, one card for brands that share a membership (WAL-007; depends on MBL)
> "brands belong to 1 owner … they might want the membership can be shared among different brands' restaurants"

- **AC-10:** the card is issued per **loyalty programme**:
  - a single-brand tenant has one card;
  - brands with separate memberships under one owner have one card per brand;
  - brands sharing one membership (MBL Model C, or Model B with pooled points) have **one** card with the programme's
    identity, which every brand in the programme scans and stamps.
  - Phase 1 already keys passes by programme (programme = restaurant until MBL ships), so Phase 4 needs no re-issue.

## UI Feedback States

| Action | Success | Warning | Rejected / failure |
|---|---|---|---|
| Member sends 「我的會員碼」 | QR image + "Add to wallet" link (zh/en) | Feature off for tenant → QR image only, as today | Not opted in → existing opt-in prompt, no link |
| Opens card page on iPhone | Tenant-branded page, member QR, balance, "Add to Apple Wallet" badge | Opened inside an in-app browser that blocks passes → "Open in Safari" hint with copy-link | Link expired/unknown → "This link has expired. Send 「我的會員碼」 again." (no QR) |
| Opens card page on Android | Same page, "Save to Google Wallet" button | Google Wallet unavailable on device → QR stays on page + hint to screenshot | Same expired state |
| Opens card page on desktop | QR + balance + "Open this link on your phone to add it to your wallet" | — | Same expired state |
| Taps add/save | Wallet's own add sheet appears | — | Pass generation fails → "We couldn't create your card. Please try again." + error logged with tenant id (no token in logs) |
| Staff scans a wallet pass | Same as scanning the WhatsApp QR today | — | Voided pass (Phase 2) → scanner shows "Card no longer valid" |
| Owner saves card design (Phase 3) | "Saved. New and existing cards will update." + preview | Image resized to fit | Image wrong type/too small → inline error naming the required size |

## Scope

**In (Phase 1, the first build slice once management says go):**
- Apple `storeCard` and Google loyalty pass per member per tenant, with branding from the existing `name` and `logo_url`
  plus a default colour.
- A card page with device detection, linked from the 「我的會員碼」 reply.
- A per-tenant on/off switch (default off).
- A one-off signed, expiring download link.
- Both languages on the pass.
- The balance snapshot at issue.
- Passes keyed by programme (= restaurant for now).

**Out (later phases of this epic):**
- live updates and voiding (Phase 2);
- the card design screen (Phase 3);
- shared-programme cards (Phase 4, needs MBL);
- per-tenant Apple accounts (WAL-008, only if D1 = b or c).

**Future (not in this epic):**
- NFC tap at the POS (Apple VAS needs Apple's approval and VAS-certified terminals; Google Smart Tap needs certification);
- lock-screen relevance by store location;
- Samsung Wallet;
- a "join from Wallet" listing (Google Loyalty Program Enrollment);
- an "add card" button on the join success page and in campaign templates.

## Explicitly Not Handled

- Rotating the loyalty token. The pass carries the same non-rotating token as today's QR, which is no worse than the
  current public QR URL. Rotation is its own item, raised by the threat model.
- Telling wallet scans apart from WhatsApp-QR scans in analytics (the QR value is the same).
- Diners who forward a pass file. Apple's `sharingProhibited` only hides the Share button, and the risk equals sharing
  a screenshot of today's QR.
- More than one active stamp campaign per tenant on the front of the card (only one is allowed today).
- Owners editing a pass for a single member.
- Pass analytics beyond count issued and count registered.

## Success Metrics

Measured for 8 weeks after a tenant turns the feature on.
- **Add rate:** passes added ÷ unique members who received the link. Target to be set by management. There is no
  baseline in HK F&B, and our own number is the learn-question of Phase 1.
- **Retention on device:** Apple registrations still active after 30 days (Phase 2 onward).
- **Visit effect:** the stamp-scan rate of members with a pass vs without, comparing the same tenant over the same weeks.

## Dependencies & Risks

- **Apple licence (D1):** this blocks the Apple part until a lawyer has read Attachment 5. With one shared Pass Type ID,
  a revocation breaks every tenant's cards at once.
- **Lead times:**
  - Apple organisation enrollment: D-U-N-S number about 7 business days, plus Apple's review;
  - Google issuer publishing review: about 2 business days (the only figure is from 2023);
  - a demo-mode HK test before Google goes live.
- **Secrets:** the pass certificate's private key, the APNs credentials and the Google service-account key all go in
  the Forge site env (encrypted at rest via `secret-box` if stored in the DB for D1-b tenants), never in git. The omc repo is public.
- **Threat model required** before the plan, because the slice touches member PII and a bearer credential: link token
  design, the pass web-service auth (`authenticationToken` per pass), pass voiding, rate limits on the card page, logs
  without tokens, and the public QR bucket (R-TOKEN).
- **Infrastructure:** APNs needs an HTTP/2 client and a long-lived connection in the BullMQ worker. Pass signing is
  CPU-light but runs on the small shared VM. Live updates need a single "balance changed" signal that the stamp RPCs and
  POS refunds don't emit today (see the gaps in balance-change events above).
- **WhatsApp in-app browser:** iOS chat links open in Safari today. WhatsApp is building an in-app browser for chat
  links (Oct 2026), and in September 2026 Instagram's and Messenger's in-app browsers blocked `.pkpass` files. Phase 1
  includes a device test and the "Open in Safari" fallback state.
- **Branding data:** names aren't bilingual and there are no brand colours, so Phase 1 cards look plain until Phase 3.

## Open Questions

1. D1–D5 above (management).
2. Does a lawyer agree that option D1-a (an OhMyClient-presented card referencing the restaurant brand) fits
   Attachment 5 §1? What wording must the tenant authorisation in our terms carry, for Apple and for Google's
   aggregator clause?
3. Should the pass show the member's name? (Recommendation: first name only, optional per tenant. Never the phone number.)
4. Should Phase 1 also put an "Add to wallet" button on the `/join/[slug]/success` page, the acquisition moment? (Kept
   out of scope until answered.)
5. Unverified, needs a device test:
   - Google loyalty-pass saving for an HK account;
   - `.pkpass` from a WhatsApp link on current iOS;
   - Google's handling of `zh-HK` vs `zh-Hant`;
   - certificate-based vs token-based APNs for pass pushes;
   - the Pass Type ID certificate lifetime.
6. For live updates, what notice text and which events notify? (Proposed: stamp +1, points earned, reward ready; never
   promotions.)

## Sources

Apple:
- Enrollment and D-U-N-S: https://developer.apple.com/programs/enroll/ · https://developer.apple.com/support/D-U-N-S/ ·
  https://developer.apple.com/support/enrollment/
- Store card and pass keys: https://developer.apple.com/documentation/walletpasses/creating-a-store-card-pass ·
  https://developer.apple.com/documentation/walletpasses/pass
- Images: https://developer.apple.com/design/human-interface-guidelines/wallet
- Building and signing: https://developer.apple.com/documentation/walletpasses/building-a-pass · WWDR G4:
  https://developer.apple.com/help/account/certificates/wwdr-intermediate-certificates/
- Certificate expiry vs revocation: https://developer.apple.com/support/certificates/
- Licence, Attachment 5: https://developer.apple.com/support/terms/apple-developer-program-license-agreement/
- Updates: https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes
- Add to Apple Wallet badge: https://developer.apple.com/wallet/add-to-apple-wallet-guidelines/
- NFC: https://developer.apple.com/wallet/loyalty-passes/
- Libraries: https://www.npmjs.com/package/passkit-generator · https://www.npmjs.com/package/@parse/node-apn
- In-app browsers: https://macrumors.com/2026/10/21/whatsapp-developing-browser-for-chat-links ·
  https://developer.apple.com/forums/thread/844595

Google:
- Countries: https://support.google.com/wallet/answer/12060037
- Issuer onboarding: https://developers.google.com/pay-wallet/products/wallet/generic/getting-started/issuer-onboarding
- Launch checklist: https://developers.google.com/wallet/retail/loyalty-cards/test-and-go-live/launch-checklist
- Classes and objects: https://developers.google.com/wallet/reference/rest/v1/loyaltyclass ·
  https://developers.google.com/wallet/reference/rest/v1/loyaltyobject
- Multi-merchant issuers: https://developers.google.com/wallet/smart-tap/introduction/issuer-configuration
- Terms (aggregators): https://developers.google.com/wallet/generic/resources/terms-of-service
- Notifications: https://developers.google.com/wallet/retail/loyalty-cards/use-cases/trigger-push-notifications
- Brand guidelines: https://developers.google.com/wallet/generic/resources/brand-guidelines

Vendors and competitors: https://passkit.com/pricing/rates/ · https://passkit.com/pricing/faq/ ·
https://www.pass2u.net/pricing · https://passninja.com/pricing · https://www.passcreator.com/en/ ·
https://eats365pos.com/apps/eber · https://help.passkit.com/en/articles/5689261-eats365-pos-integration-quickstart
