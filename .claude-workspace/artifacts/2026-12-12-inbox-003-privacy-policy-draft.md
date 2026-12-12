---
id: artifacts/2026-12-12-inbox-003-privacy-policy-draft
type: artifact
author: dev
created: 2026-12-12
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-12-inbox-003-inbound-media, kanban:INBOX-003]
---

# OhMyClient Privacy Policy: redline draft for AI processing of diner messages (INBOX-003)

> **DRAFT FOR LEGAL REVIEW. NOT PUBLISHED. NOT LEGAL ADVICE.**
> This draft proposes wording only. It has not been reviewed by a lawyer. The live policy at
> ohmyclient.io/privacy-policy.html is unchanged. The "Basis" entries and the reviewer notes are for
> the owner and counsel only and are not policy text.

## Summary

The live OhMyClient Privacy Policy (OMC Technology Limited; the page shows two different "Last updated"
dates, see Q12) names no AI provider and says nothing about AI processing. The released code already
sends the text of diners' WhatsApp messages to Google Gemini (Google LLC) in two places: a classifier
that routes messages (booking requests, requests to stop marketing), and an optional AI reply agent that
drafts or sends replies. INBOX-003 will also send diners' **photos and voice notes** to Gemini, for the
pilot restaurant only at first, and will store those photos and voice notes for 90 days. The changes
below disclose this processing: what is collected (§4), why (§5), who receives it (§6, §7), where it is
processed (§8), how long it is kept (§9) and how automated replies and handover to staff work (§17). One
finding contradicts the brief: **receipt photos are not read by Gemini today.** The code sends them to an
external receipt-extraction service, FlowForge, and the Gemini receipt parser in the repository is not
called anywhere. The draft therefore leaves the receipt provider as an owner/counsel decision (Q1)
instead of naming Google for it.

## Facts this draft relies on (live today vs added by INBOX-003)

"Live today" means present in released code (develop `d3cad276`). Whether a given restaurant has a
feature switched on is database configuration and cannot be read from the repository.

| # | Fact | Status | Basis (repo path, or the live policy) |
|---|---|---|---|
| F1 | The text of a diner's unmatched free-text message, cut to 1,000 characters, goes to the Google Gemini Decisions API (`gemini-decision-1`) to classify booking intent and opt-out requests. No phone number is in the request. | Live today, for restaurants with booking on and AI routing not switched off (on by default) | `src/infrastructure/gemini/decisions-client.ts:31-32,78-87`; `src/domain/services/booking-intent.ts:15`; `src/application/booking/route-booking-intent.ts:60`; `src/application/opt-out/assess-opt-out.ts:6,32`; `src/domain/value-objects/booking-config.ts:99` |
| F2 | The AI reply agent calls Gemini `generateContent` (default model `gemini-3.8-flash`, fallback `gemini-3.5-flash-lite`). It sends the restaurant's instructions and knowledge text, the diner's recent messages (up to 10 by default, within the history period), and tool results: points balance, stamp-card progress, rewards, the diner's upcoming bookings, the restaurant's contact link. No phone number is in the request. | Live today; mode `off` by default, `shadow` (draft only) or `auto` (sent) per restaurant | `src/infrastructure/gemini/agent-client.ts:50,216-222`; `src/domain/ports/agent-model.ts:40-59`; `src/application/agent/process-agent-reply.ts:373-390,487`; `src/domain/value-objects/agent-config.ts:17,56-58,119,128`; `src/infrastructure/supabase/repositories/agent-tool-repository.ts:27-56` |
| F3 | Receipt photos are downloaded from WhatsApp (through Kapso) and sent to FlowForge (`/api/v1/jobs/extract`, `extraction_mode: vllm`) to read the total, items, receipt number, merchant name and signs of tampering. The Gemini receipt parser (`receipt-parser.ts`) has no callers. | Live today, every restaurant; unchanged by INBOX-003 (AC-5) | `src/application/process-receipt.ts:25`; `src/infrastructure/flowforge/client.ts:10-40,51,107,129`; `src/infrastructure/gemini/receipt-parser.ts:20` (no callers in `src/` or `scripts/`) |
| F4 | Points are awarded automatically when the receipt reading's confidence is at or above a threshold; otherwise the diner is asked to confirm, or the receipt is rejected and the diner told. A layout check can mark a receipt `flagged`, which shows in the Merchant's dashboard. | Live today | `src/application/process-receipt.ts:43-62`; `src/application/verify-receipt-layout.ts:32`; `src/app/api/dashboard/receipts/flagged/route.ts` |
| F5 | Today a voice note becomes the text `[audio message]`; no audio leaves the system. Every photo goes to the receipt handler. | Live today; changed by INBOX-003 | `src/domain/inbox/inbound-content.ts`; `src/app/api/webhooks/whatsapp/route-resolver.ts:40`; spec "Today" |
| F6 | Photos go to the Gemini Decisions model, which decides whether a photo is a receipt. A receipt still goes to the receipt handler (F3). Other photos go to the opt-out check, the booking router and the reply agent. If the Decisions call fails, the photo goes to the receipt handler. | INBOX-003 (not yet built), inbox-enabled restaurants only (pilot: OhMyClient's own restaurant) | spec AC-5, AC-6, AC-7, AC-9; spec Open Question 1 (default stands) |
| F7 | Voice notes and audio files go to the opt-out check, the booking router and the reply agent as audio. No transcript is shown to staff. | INBOX-003, pilot only | spec AC-8; "Explicitly Not Handled" |
| F8 | Photos and voice notes are downloaded once from WhatsApp (Kapso), stored privately, readable only through short-lived links for that restaurant's logged-in staff, and deleted with the inbox message at 90 days. Size caps: 5 MB images, 16 MB audio. | INBOX-003, pilot only | spec AC-4, AC-10, Open Question 4 |
| F9 | Inbox retention: message bodies (and the text and raw payloads of the matching `whatsapp_messages` rows) are cleared once older than **90 days**; a conversation is deleted 12 months after its last message. A daily Forge job runs it (20:15 UTC). | Live today, inbox-enabled restaurants only | `src/domain/inbox/retention-policy.ts:7-8`; `src/application/inbox/prune-inbox.ts`; `supabase/migrations/113_inbox_restaurant_switch.sql:37-69`; `.claude-workspace/deploys/evidence/2026-12-10-inbox-001-w3r4/forge-job-create.log` |
| F10 | AI reply history is deleted hourly after the restaurant's history period: 24 to 168 hours, 72 hours by default. | Live today | `src/application/agent/purge-agent-messages.ts:1-6`; `src/domain/value-objects/agent-config.ts:106,129` |
| F11 | Handover: the agent's `handoff_to_staff` tool silences automated replies for the restaurant's silence period (1 to 72 hours, 12 by default) and, with the inbox on, hands the conversation to staff. Before every send the worker checks whether staff have taken the conversation over; if so, nothing is sent. Every automatically sent reply carries a disclosure line that can be reworded but not removed (default `🤖 自動回覆 Automated reply`). | Live today | `src/application/agent/agent-tools.ts:44-48,119-127`; `src/application/agent/agent-deps.ts:88-93`; `src/domain/value-objects/agent-config.ts:59,111,134`; `src/application/agent/process-agent-reply.ts:9,211` |
| F12 | The agent can create a booking request (staff decide it), change or cancel the diner's own booking after a read-back and the diner's confirmation, and start a booking deposit link, when the restaurant enables those tools. They are off by default. | Live today | `src/domain/value-objects/agent-config.ts:28-55`; `src/application/agent/agent-booking-change-tools.ts:1-12`; `src/application/agent/agent-deps.ts:64-65` |
| F13 | All Gemini calls go to `generativelanguage.googleapis.com/v1beta` (Gemini Developer API) with a single API key. No processing region is set in our configuration. | Live today | `decisions-client.ts:31`; `agent-client.ts:50` |
| F14 | No face or voice recognition exists in the code (repo search for face/voiceprint/speaker/biometric found none). | Live today | search of `src/` and `receipt-layout-service/app/` |

## Redlines

Section numbers and titles are those of the live page. Current text is quoted from the live snapshot
(fetched 2026-12-12). The EN and 繁中 versions are on the same page, so both were available.
In "Proposed", **bold** marks new or changed words. Square brackets `[...]` mark choices the owner or
counsel must make before publishing.

### R1. Header: "Last updated"

| | |
|---|---|
| Current (EN) | Last updated: 6 June 2026 (static HTML). The page script then replaces it with "Last updated: March 30, 2026" (see Q12). |
| Current (繁中) | 最後更新：2026 年 3 月 30 日 (set by the page script) |
| Proposed (EN) | Last updated: **[publication date, e.g. 2026-12-__]** |
| Proposed (繁中) | 最後更新：**[發佈日期，例如 2026 年 12 月 __ 日]** |
| Why | §18 says the date shows when the policy was last revised; a material change needs a new date. The script must also be changed, or it will keep overwriting the date. |
| Basis | live policy (static line 57; script line 503) |

### R2. §4 Personal Data We Collect: "Messaging data" bullet

| | |
|---|---|
| Current (EN) | Messaging data: the content, attachments, metadata, delivery status, and read receipts of messages exchanged through the WhatsApp Business Platform in connection with the Services, as well as broadcast lists and message template records. |
| Current (繁中) | 訊息資料：透過 WhatsApp Business 平台就本服務交換的訊息內容、附件、元數據、傳送狀態及已讀回條，以及廣播名單和訊息範本紀錄。 |
| Proposed (EN) | Messaging data: the content of messages exchanged through the WhatsApp Business Platform in connection with the Services, **including text, photos (for example, receipts, dishes, menus or screenshots) and voice notes or other audio recordings that End Customers send, with any caption,** together with attachments, metadata, delivery status, and read receipts, as well as broadcast lists and message template records. |
| Proposed (繁中) | 訊息資料：透過 WhatsApp Business 平台就本服務交換的訊息內容，**包括最終客戶傳送的文字、相片（例如收據、菜式、餐牌或螢幕截圖）及語音訊息或其他錄音，連同相關說明文字，**以及附件、元數據、傳送狀態及已讀回條，以及廣播名單和訊息範本紀錄。 |
| Why | The owner asked for photos and voice notes to be named. "Content … attachments" arguably covers them, but a diner would not expect a voice recording to be analysed by AI from that wording. |
| Basis | F3, F6, F7, F8 |

### R3. §4: special categories paragraph (added sentence)

| | |
|---|---|
| Current (EN) | We do not intentionally collect special categories of personal data (for example, data revealing racial or ethnic origin, religious beliefs, health, or biometric data). Please do not submit such data through the Services. |
| Current (繁中) | 我們不會刻意收集特殊類別的個人資料（例如顯示種族或民族出身、宗教信仰、健康或生物特徵的資料）。請勿透過本服務提交此類資料。 |
| Proposed (EN) | *(current text unchanged, then add:)* **Photos and voice notes that End Customers choose to send may show people or contain a person's voice, and may incidentally reveal other information about them. We use them only for the purposes described in Section 5. We do not use them to recognise or identify anyone by their face or voice.** |
| Proposed (繁中) | *（保留現有文字，並加入：）* **最終客戶自行傳送的相片及語音訊息可能顯示人物或包含其聲音，亦可能附帶透露與其有關的其他資料。我們只會將其用於第 5 節所述目的，不會利用其透過面貌或聲音辨認或識別任何人。** |
| Why | A photo or a voice recording can carry special-category data (a face, a voice, health details such as an allergy). The current wording asks people not to submit such data, but the new features invite photos and voice notes. |
| Basis | F14; F6, F7 (purposes) |

### R4. §5 How We Use Personal Data: new purpose bullet (after "Provide the Services")

| | |
|---|---|
| Current (EN) | *(no such bullet)* |
| Current (繁中) | *（沒有此項）* |
| Proposed (EN) | **AI-assisted message handling — on behalf of Merchants, to read and understand the messages End Customers send (text and, where the Merchant uses these features, photos and voice notes) so that each message reaches the right feature (for example, a booking request, a receipt for loyalty points, or a request to stop marketing messages), to read receipts, and to draft or send replies on the Merchant's behalf. This uses artificial intelligence (AI) models from the providers listed in Section 7 (see also Section 17). (Performance of our contract with the Merchant.)** |
| Proposed (繁中) | **AI 輔助訊息處理 — 代商戶閱讀及理解最終客戶傳送的訊息（文字，以及在商戶使用相關功能時的相片及語音訊息），使每則訊息交由合適的功能處理（例如訂座要求、用作積分的收據，或停止接收行銷訊息的要求），並讀取收據，以及代商戶草擬或傳送回覆。此類處理使用第 7 節所列供應商提供的人工智能（AI）模型（另見第 17 節）。（履行我們與商戶的合約。）** |
| Why | Existing purposes ("Provide the Services") do not say that message content is analysed by AI. The bracketed lawful-basis label follows the page's pattern; for End Customer data OMC is a processor, so counsel should confirm the label (Q6). |
| Basis | F1, F2, F3, F6, F7 |

### R5. §6 How We Share Personal Data: "Service providers and sub-processors" bullet

| | |
|---|---|
| Current (EN) | Service providers and sub-processors: cloud hosting, database, analytics, email delivery, customer support, payment processing, error monitoring, and the WhatsApp Business Platform operated by Meta Platforms, Inc. and its affiliates. These providers are bound by written agreements imposing confidentiality and data-protection obligations consistent with this Policy. |
| Current (繁中) | 服務供應商及分包處理者：包括雲端託管、資料庫、分析、電郵發送、客戶支援、付款處理、錯誤監控，以及由 Meta Platforms, Inc. 及其關聯公司營運的 WhatsApp Business 平台。所有供應商均受書面協議約束，承擔與本政策一致的保密及資料保護義務。 |
| Proposed (EN) | Service providers and sub-processors: cloud hosting, database, analytics, email delivery, customer support, payment processing, error monitoring, **artificial intelligence (AI) services (including Google Gemini, provided by Google LLC), receipt reading,** and the WhatsApp Business Platform operated by Meta Platforms, Inc. and its affiliates. These providers are bound by written agreements imposing confidentiality and data-protection obligations consistent with this Policy. |
| Proposed (繁中) | 服務供應商及分包處理者：包括雲端託管、資料庫、分析、電郵發送、客戶支援、付款處理、錯誤監控、**人工智能（AI）服務（包括由 Google LLC 提供的 Google Gemini）、收據讀取，**以及由 Meta Platforms, Inc. 及其關聯公司營運的 WhatsApp Business 平台。所有供應商均受書面協議約束，承擔與本政策一致的保密及資料保護義務。 |
| Why | §6 lists the recipient categories; without this it contradicts the new §7 entry. The last sentence ("written agreements") is unchanged but must be checked for Google (Q2) and FlowForge (Q1). |
| Basis | F1, F2, F3 |

### R6. §7 Sub-processors: new categories

| | |
|---|---|
| Current (EN) | Six categories: cloud infrastructure and hosting; WhatsApp messaging (Meta); email and transactional notifications; payment processing; analytics and product monitoring; customer support tooling. No AI category. |
| Current (繁中) | 六個類別：雲端基礎設施及託管；WhatsApp 訊息服務（Meta）；電郵及交易通知；付款處理；分析及產品監控；客戶支援工具。沒有 AI 類別。 |
| Proposed (EN) | *(add after "WhatsApp messaging":)* **Artificial intelligence (AI) and machine learning — Google LLC (Google Gemini API), to route incoming messages, to understand photos and voice notes that End Customers send, and to draft or send automated replies on behalf of Merchants.**<br>**Receipt reading — [OWNER/COUNSEL: name the receipt-extraction provider (FlowForge, operator to be confirmed) and, if it uses another AI provider, that provider], to read the amount and details shown on receipt photos.**<br>*(optional, see Q13:)* WhatsApp messaging — Meta Platforms, Inc. and its affiliates, providing the WhatsApp Business Platform**[, and Kapso, our WhatsApp Business Platform service provider, through which messages and media are sent and received]**. |
| Proposed (繁中) | *（於「WhatsApp 訊息服務」之後加入：）* **人工智能（AI）及機器學習 — Google LLC（Google Gemini API），用以分流收到的訊息、理解最終客戶傳送的相片及語音訊息，以及代商戶草擬或傳送自動回覆。**<br>**收據讀取 — [由東主／律師確定：收據擷取服務供應商名稱（FlowForge，營運者待確認），及其如使用其他 AI 供應商，該供應商名稱]，用以讀取收據相片上的金額及詳情。**<br>*（可選，見 Q13：）* WhatsApp 訊息服務 — Meta Platforms, Inc. 及其關聯公司，提供 WhatsApp Business 平台**[，以及 Kapso（我們的 WhatsApp Business 平台服務供應商，訊息及媒體經其傳送及接收）]**。 |
| Why | The owner asked for the AI category with Google Gemini named. The code shows a second recipient of diner photos (FlowForge), which the policy must also cover. That provider is not Google, so this is raised as an escalation (Q1). |
| Basis | F1, F2, F3, F6, F7; Kapso: `src/infrastructure/flowforge/client.ts:91-95` (`api.kapso.ai`) |

### R7. §8 International Transfers: added sentence

| | |
|---|---|
| Current (EN) | OMC Technology Limited is based in Hong Kong. Personal data may be transferred to, stored, and processed in jurisdictions outside Hong Kong, including locations where our sub-processors operate. Where personal data is transferred … in line with this Policy and applicable law. |
| Current (繁中) | OMC Technology Limited 位於香港。個人資料可能會被傳輸至、儲存於及於香港以外的司法管轄區處理，包括我們分包處理者的所在地。若個人資料傳輸至……確保個人資料持續按本政策及適用法律受到保護。 |
| Proposed (EN) | *(current text unchanged, then add:)* **In particular, messages, photos and voice notes processed with Google Gemini may be processed outside Hong Kong. We do not select a processing location when we use the Google Gemini API.** |
| Proposed (繁中) | *（保留現有文字，並加入：）* **特別是，經 Google Gemini 處理的訊息、相片及語音訊息可能在香港以外地方處理。我們使用 Google Gemini API 時並無指定處理地點。** |
| Why | The configured endpoint is Google's Gemini Developer API with no region setting, so processing outside Hong Kong cannot be ruled out. The repository shows no country, so none is named (Q3). Whether the "appropriate safeguards" sentence holds for Google is Q2. |
| Basis | F13 |

### R8. §9 Data Retention: message content, media, AI history

| | |
|---|---|
| Current (EN) | Messaging metadata: retained for the period necessary to provide messaging functionality, comply with WhatsApp/Meta requirements, and audit delivery. *(No bullet on message content or media.)* |
| Current (繁中) | 訊息元數據：於提供訊息功能、遵守 WhatsApp／Meta 要求及審計傳送所需的期間內保留。*（沒有關於訊息內容或媒體的項目。）* |
| Proposed (EN) | *(keep the "Messaging metadata" bullet, then add:)*<br>**Message content in the OhMyClient inbox: where a Merchant uses the OhMyClient inbox, the content of each message, including photos and voice notes and our stored copies of them, is deleted by a daily process once the message is 90 days old. The conversation record is deleted 12 months after its last message.**<br>**AI reply history: the recent messages kept so that automated replies can follow a conversation are deleted after a period the Merchant sets, between 24 hours and 7 days (72 hours unless the Merchant changes it).** |
| Proposed (繁中) | *（保留「訊息元數據」一項，並加入：）*<br>**OhMyClient 收件匣內的訊息內容：如商戶使用 OhMyClient 收件匣，每則訊息的內容（包括相片、語音訊息及我們儲存的副本）會在訊息滿 90 日後，由每日執行的程序刪除。對話紀錄會在最後一則訊息後 12 個月刪除。**<br>**AI 回覆紀錄：為使自動回覆能跟進對話而保留的近期訊息，會在商戶設定的期間（24 小時至 7 日，商戶未更改時為 72 小時）後刪除。** |
| Why | The owner asked for message content and media at 90 days. The 90-day rule applies **only to inbox-enabled restaurants** (the pilot), so the text is scoped to the inbox. Stored photos and voice notes exist only once INBOX-003 ships (F8). Retention for receipt photos and for message content of restaurants without the inbox is not set in code and is left out (Q9). |
| Basis | F8, F9 (`INBOX_BODY_RETENTION_DAYS = 90`, `INBOX_CONVERSATION_RETENTION_MONTHS = 12`), F10 |

### R9. §17 Automated Decision-Making: replaced

| | |
|---|---|
| Current (EN) | OMC Technology Limited does not use the personal data described in this Policy to make solely automated decisions that produce legal effects concerning you or similarly significantly affect you. Where we deploy analytics or scoring features in the future (for example, anti-fraud risk scoring or campaign performance scoring), we will provide additional information and rights where required by applicable law. |
| Current (繁中) | OMC Technology Limited 不會利用本政策所述的個人資料作出僅以自動化方式進行、對你產生法律效果或同樣重大影響的決策。若我們日後部署分析或評分功能（例如防欺詐風險評分或活動成效評分），我們將在適用法律要求下提供額外資訊及權利。 |
| Proposed (EN) | **17. Automated Processing and Decision-Making**<br>**Some features of the Services process the messages that End Customers send to a Merchant on WhatsApp automatically, including with artificial intelligence (AI):**<br>**• Message routing — an AI model reads incoming messages (text and, where the Merchant uses these features, photos and voice notes) to decide which feature handles them, for example a booking request, a request to stop marketing messages, or whether a photo is a receipt.**<br>**• Receipt reading — receipt photos are read automatically. Based on the result, loyalty points may be awarded, the End Customer may be asked to confirm the amount, or the receipt may be rejected. Receipts flagged as possibly altered are shown to the Merchant's staff.**<br>**• Automated replies — where a Merchant switches on the AI reply agent, replies may be generated and recorded without being sent, or sent automatically. Every reply sent automatically is marked as an automated reply. If the Merchant allows it, the agent can also take booking requests and, after reading the details back and receiving the End Customer's confirmation, change or cancel that End Customer's booking.**<br>**• Talking to a person — an End Customer can ask to speak to staff at any time. The conversation is then passed to the Merchant's staff and automated replies pause. Once staff take over a conversation, no automated reply is sent in it.**<br>**[COUNSEL TO CONFIRM:] These features are not used to make decisions that produce legal effects concerning End Customers or similarly significantly affect them.** An End Customer who disagrees with an automated outcome (for example, a rejected receipt) can contact the Merchant. Where we deploy analytics or scoring features in the future (for example, anti-fraud risk scoring or campaign performance scoring), we will provide additional information and rights where required by applicable law. |
| Proposed (繁中) | **17. 自動化處理及決策**<br>**本服務的部分功能會以自動化方式（包括使用人工智能（AI））處理最終客戶透過 WhatsApp 向商戶傳送的訊息：**<br>**• 訊息分流 — AI 模型會閱讀收到的訊息（文字，以及在商戶使用相關功能時的相片及語音訊息），以決定交由哪項功能處理，例如訂座要求、停止接收行銷訊息的要求，或判斷相片是否為收據。**<br>**• 收據讀取 — 收據相片會被自動讀取。系統會按讀取結果發放會員積分、請最終客戶確認金額，或拒絕該收據。被標示為可能經修改的收據會交由商戶職員查閱。**<br>**• 自動回覆 — 如商戶啟用 AI 回覆助手，回覆可能只會生成及記錄而不傳送，或會自動傳送。每則自動傳送的回覆均會標示為自動回覆。如商戶允許，助手亦可接收訂座要求，並在覆述詳情及取得最終客戶確認後，更改或取消該最終客戶的訂座。**<br>**• 與職員對話 — 最終客戶可隨時要求與職員對話。對話隨即轉交商戶職員，自動回覆亦會暫停。職員接手對話後，該對話不會再傳送任何自動回覆。**<br>**[待律師確認：] 上述功能不會用於作出對最終客戶產生法律效果或同樣重大影響的決策。**最終客戶如不同意自動化處理的結果（例如收據被拒），可聯絡相關商戶。若我們日後部署分析或評分功能（例如防欺詐風險評分或活動成效評分），我們將在適用法律要求下提供額外資訊及權利。 |
| Why | The owner asked for §17 to cover automated replies and routing, human handover and "no legal effect". The current text says no automated decisions are made and is silent on receipts being accepted or rejected automatically, which already happens (F4). The "no legal effect" sentence is a legal conclusion, so it is kept in brackets for counsel (Q7). "Pause" is used without a duration because the period is set per restaurant (1–72 hours). |
| Basis | F1, F2, F4, F6, F7, F11, F12 |

### Sections checked and left unchanged

- §2 Scope and Roles: still accurate (Merchant = controller, OMC = processor for End Customer data). The AI-specific points are under Q6.
- §10 Data Security, §11, §12, §13, §14, §15, §16, §18, §19: nothing in this change makes them inaccurate. §16 is touched by Q11.

## Reviewer notes: PDPO (Cap. 486)

These are points for counsel, not legal conclusions.

- **Controller/processor split.** For End Customer (diner) data the Merchant is the data user (controller) and OMC processes on its behalf (§2). Google, and the receipt-extraction provider, would then be OMC's sub-processors. In the pilot the inbox-enabled restaurant is OhMyClient's own tenant, so OMC may be the data user for those diners (spec Scope; Open Question 1).
- **DPP1 (purpose and manner of collection).** On or before collection, the data user must take practicable steps to tell the data subject the purpose and the classes of transferees. A website policy may not reach a diner who only uses WhatsApp. See Q4.
- **DPP3 (use).** Photos were previously used only for receipts, and voice notes were not processed. Using them for routing and replies may be a new purpose for data collected under the earlier notice. See Q5.
- **DPP2 / DPP4 (retention, security).** The retention periods in R8 come from code. The security of data at Google depends on Google's terms (Q2).
- **DPP5 (openness).** This redline is the DPP5 update. Both language versions should change together.
- **Cross-border transfer.** See Q3. Counsel to confirm how PDPO s.33 and current PCPD guidance apply. *(Status of s.33 not checked in this run.)*
- **PCPD AI guidance.** Counsel may wish to check the PCPD's published guidance on AI and personal data. *(Unconfirmed: from general knowledge, not checked in this run.)*

## Questions for counsel/owner

1. **[Escalation] Receipt photos go to FlowForge, not Gemini.** The code sends every receipt photo to FlowForge (`FLOWFORGE_API_URL`, `extraction_mode: vllm`). The brief assumed Gemini. Who operates FlowForge, which AI model it uses (and whether that model is a third-party provider), where it processes, how long it keeps the photos, and under what agreement? The §7 entry (R6) has a placeholder until this is answered. Under INBOX-003 a receipt photo goes to **both** Gemini (to decide that it is a receipt) and FlowForge.
2. **Google's terms.** The owner states the production Gemini key is on the paid tier (spec, owner decision 2026-12-10). The repository cannot show which terms apply. Counsel to confirm from Google's current Gemini API terms: whether Google uses prompts, photos and audio to improve its products, how long Google keeps them (including for abuse monitoring), and whether Google's data processing terms support the §6/§7 statement that sub-processors act "only on our instructions" under a written agreement. If the terms support it, counsel may add a sentence such as "Google does not use this data to train its models." It is not in the draft because it could not be verified.
3. **Processing location.** Should §8 name countries (for example, the United States)? The repository shows only that no region is selected (F13).
4. **Notice at the point of sending (WhatsApp).** A diner sending a photo or voice note on WhatsApp may never see the website policy. Today the only in-chat signal is the disclosure line on automatically sent replies (F11), which appears after the diner's message has been processed. Is a short collection notice needed in the chat (for example, in the join/welcome message, the WhatsApp business profile, or a link in the disclosure line), and is it the Merchant's notice or OMC's?
5. **Existing members.** Do diners who joined under the current notice need a new notice, or their consent, before their photos and voice notes go to AI routing and replies (DPP3)?
6. **Merchant instructions.** AI routing is on by default for restaurants with booking on (Merchants can switch it off; `booking-config.ts:99`). The reply agent is off by default. Is an opt-out default a "documented instruction" from the Merchant? Does the Merchant agreement need an AI/sub-processor clause? What lawful-basis label fits R4?
7. **§17 "no legal or similarly significant effect".** The agent can create booking requests, change or cancel a diner's booking after confirmation, and start a deposit payment link (F12). Receipts can be rejected automatically (F4). Does the bracketed sentence hold?
8. **Special categories.** Photos can show faces and health information (for example, allergies), and voice notes contain a voice. Is R3 enough, given the policy asks people not to submit such data while the features invite photos and voice notes?
9. **Retention gaps.** Not set in code, so not stated: how long receipt photos and receipt records are kept; message content for restaurants without the inbox (their `whatsapp_messages` previews are not cleared by the 90-day job); `inbound_classifications` rows (label and confidence only, no message text; no purge found). Is the current "period necessary" wording enough for these?
10. **Timing.** The spec says the approved wording must be live before the release check (AC-12). The 90-day deletion of stored photos and voice notes (R8) becomes true only when INBOX-003 ships. Publish together with the release, or with wording that covers the gap?
11. **Children.** §16 says OMC does not knowingly collect data from under-16s. Diners of a restaurant may include minors who send photos or voice notes. Does §16 need a diner-specific sentence?
12. **Website bug (owner).** The live page shows "Last updated: 6 June 2026" in the HTML, but its script replaces it with "March 30, 2026" (EN) and 「2026 年 3 月 30 日」 (繁中), so visitors see March 30. The new date must be set in both places.
13. **Kapso.** All WhatsApp messages and media pass through Kapso (`api.kapso.ai`), which §7 does not name. This is not new with INBOX-003. Add it (R6, optional line)?
14. **Language precedence.** Which version prevails if the EN and 繁中 texts differ?

## Not claimed

Left out of the proposed text because they could not be verified from the repository or the live policy:

- That Google does not use our data to train or improve its models, and how long Google keeps it (Q2).
- Any named country or region where Gemini processing happens (Q3).
- That receipts are read by Google Gemini. The code sends them to FlowForge; `receipt-parser.ts` (Gemini) is not called (F3).
- Whether FlowForge uses AI from another provider, or who operates it (Q1).
- Where the self-hosted receipt layout-check service (`receipt-layout-service/`, computer-vision models, no external AI calls found) runs in production, or whether it runs there at all. Its default URL is localhost, and the deploy README says to set it only "if layout service is hosted".
- Which restaurants have AI routing or the reply agent switched on (database configuration).
- How long receipt photos and non-inbox message content are kept (Q9).
- That diners are told about AI processing inside WhatsApp before they send (Q4).
- That no other AI provider receives diner data. Searching `src/` found only Gemini and FlowForge; the `OPENAI_API_KEY` line in `supabase/config.toml` configures the local Supabase Studio developer tool, not the service. This is a search result, not a guarantee, so the policy text makes no "only" claim.
