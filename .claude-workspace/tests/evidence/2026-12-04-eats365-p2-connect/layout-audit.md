# Layout audit (ui-layout-audit layout-audit.js), Eats365 card, admin, en

| breakpoint | screen | check | element | sev (raw) | status |
|---|---|---|---|---|---|
| desktop 1440 | /dashboard/integrations/<id> (eats365 card) | row-misaligned | div.flex.min-h-screen: aside vs main (app shell) | warning | pre-existing app shell, not in this diff |
| mobile 390x844x2 | same | clipped-content | input#eats365-sid, 139px | blocking | downgraded: read-only input scrolls horizontally, Copy button copies the full value (same pattern as inbound-credentials-card) |
| mobile 390x844x2 | same | clipped-content | input#eats365-host-url, 195px | blocking | downgraded: same reason |
| mobile 390x844x2 | same | touch-target-small | a "Back to integrations" (detail header) | warning | pre-existing header, not in this diff |
| mobile 390x844x2 | same | touch-target-under-44 | 7 targets | info | listed only |

Desktop: 0 blocking. Mobile: 0 confirmed blocking. CLS 0.002. Screenshot: 09-card-en-admin-390.png.
Brief AC-4 asks for desktop only; the mobile pass is extra.
