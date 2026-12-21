# Orb Integration — Decision Log

Concise, **high-level** record of *why* each decision was made while wiring the
Orb console pages from mock `DATA` to the real API. One or two lines per
decision — the reasoning, not the code.

Companions: `ORB_PAGE_COMPLETION_TRACKER.md` (status) · `../docs/ORB_NON_API_DATA.md`
(what the API can't supply yet).

**Entry format:** `Decision — why. [scope]`

---

## Overview — `pages/overview/index.js` — Sprint 1

- ✅ **Top row (Knowledge Readiness + Needs you) — commented out** (2026-12-15).
  Why: the Knowledge Readiness card is already built and API-wired on the
  **Knowledge page**; re-integrating it on Overview would duplicate that work.
  Commented (not deleted) so it can be restored later; imports kept for easy restore.
- ✅ **Bottom row (Visit → booking funnel + "When visitors talk") — commented out** (2026-12-15).
  Why: **deferred to Sprint 2** — out of this sprint's integration scope.
- **Sprint 1 scope:** only the remaining Overview content is wired to `ws.*`
  this sprint (Patient enquiries, the two StatCards, What visitors ask, header/
  footer); the commented cards return in Sprint 2.
- ✅ **"Patient enquiries" card repurposed → "Questions per day"** (2026-12-15).
  Why: align the Overview card with the dashboard's "Questions per day" so it can
  be wired to a single daily-questions series. Changes: heading → "Questions per
  day"; **Last week** comparison series removed (legend + dashed line); headline
  **208 · ↑17.5%** commented; **Booked / Showed up / Per 1,000 visitors** stats
  commented. Edited `PatientEnquiriesCard.js` (render) + `overview/index.js` (data).
- ✅ **"When visitors talk to Orb" WIRED to `ws.getTraffic`** (2026-12-15) — **first real API wiring on Overview.**
  Card rebuilt: a **weekday dropdown** → that day's **24-hour** bar chart (X=hours,
  Y=questions) from `traffic.grid[weekday]`; old all-days (`byHour`) chart commented.
  **Busiest/quietest** written from `insights.peakWindow`/`quietWindow` (formatted
  "9–11 pm"); headline **%** from `insights.outsideHours.share`. Fetched with React
  Query (`['orb-traffic', days]`), range selector → `days` (7/30). Caveats: `pct`
  needs business hours set (else "—"); `insights` is null when traffic < 20 questions
  (busiest/quietest show "—"). No loading/empty state yet. Mock `WHEN_TALK_GRID`/
  `DATA.whenTalk` left in file but unused.
- ✅ **Row 2 right section commented out** (2026-12-15): "Answered by Orb" +
  "Cost per enquiry" StatCards and "What visitors ask". Overview now shows only
  Questions per day (left) + When visitors talk to Orb; these return when wired.
- ✅ **Day-summary chip commented out** (2026-12-15).
  Why: its fields (Enquiries · Booked · Last week) are **not API-backed** — "Booked"
  has no source at all; a comparison isn't a direct endpoint. **Wire later** as a
  questions-based summary derived from `ws.getDailyUsage` (e.g. "Week of X ·
  Questions N · Last week M"). See Pending wiring below.

---

## Overview — layout & card parity — 2026-12-18

Design decisions from reworking the Overview top row and the traffic card.

- ✅ **Top row = three sections in one row** (2026-12-18). The four headline tiles
  render as a **2×2 block** (`OverviewStats`), then the **Knowledge readiness**
  card, then the **Setup** card — `lg:grid-cols-3` (equal thirds) on desktop,
  stacked on mobile. Why: fit the stats and the two cards into one scannable band
  instead of separate stacked rows. `OverviewStats` keeps its own internal 2×2
  grid so the page grid stays three columns. [overview/index.js, OverviewStats.js]
- ✅ **Stat tiles — title + figure horizontally centred** (2026-12-18) via a new
  opt-in `center` prop on `StatCard` (drops the header row, centres the title and
  value). Why: the 2×2 tiles read better centred; opt-in so other `StatCard`
  users (e.g. `/usage`) are untouched. [StatCard.js]
- ✅ **`TrafficHeatmapCard` brought to parity with the dashboard `TrafficCard`**
  (2026-12-18). Added the **insights row** (busiest time / busiest day / outside-
  hours share, with a quietest-time fallback when business hours aren't set), the
  **"Questions by hour of day"** histogram, and the **All / Support / Sales bot
  filter** (shown only when the tenant deploys both bots). Why: the data was
  already fetched by `useTraffic` but unused; close the gap in the Orb palette
  with a plain CSS grid, no chart library. [overview/TrafficHeatmapCard.js]
- ✅ **Bot filter threaded through the shared hook** (2026-12-18): `useTraffic(days, bot)`
  and `QK.traffic(days, bot)` — `bot` is part of the query key so each bot caches
  separately; `bot = null` means all (backward-compatible). [queries.js]
- ⚠️ **Index against the raw API order, not the display order** (2026-12-18). The
  traffic grid is Sunday-first; the heatmap reorders to Monday-first for display,
  but the insights row and by-hour chart read the **raw** `insights` / `byHour` /
  `byDay` / `dayKeys` arrays so day indices line up. Reorder for the eye, index
  against the source. [overview/TrafficHeatmapCard.js]

---

## Tickets — `pages/tickets/index.js`

- ✅ **Header toggle added: Tickets | Escalation** (2026-12-15).
  Two-button `Segmented` in the page header switches the whole view. **Tickets**
  view = the existing list/detail (unchanged, still mock). **Escalation** view =
  `components/orb/tickets/EscalationConfig.js`. Built responsive (mobile + desktop)
  per the new parity rule. Filters (date/branch) show only in the Tickets view.
- ✅ **Escalation view WIRED to `ws.getEscalation` / `ws.saveEscalation`** (2026-12-15)
  via **React Query** (`useQuery` load + `useMutation` save → `invalidateQueries`).
  Same fields/behaviour as the dashboard `EscalationSettings` (keywords+toggle,
  per-day business hours, reply ETA, off-hours message). Form hydrates from the
  query (`refetchOnWindowFocus:false` so edits aren't clobbered); loading/error/
  saved states shown inline. **Still mock:** the tickets list/detail
  (`ws.listTickets` / `ws.answerTicket`) — next.
- ✅ **"Asked for a person" tab WIRED to `ws.listTickets`** (2026-12-15, React Query,
  available-fields-only). Filters `kind = 'human_request'`, oldest-first ("longest
  waiting"). Mapped: name (`visitorName`), question (`query`), phone/email
  (`contactPhone`/`contactEmail`), AI summary (`summary`), "Left details/No contact
  left" pill (derived), "Waiting N" (derived from `createdAt`). `PersonDetail` now
  hides the transcript + summary-meta when absent. Dynamic count on the tab chip.
  **Deliberately NOT wired (decision next chat):** visitor **language**, contact
  **preference** ("prefers"), the **message transcript** (needs `ws.getSession`),
  demo/form/contact ticket **kinds**, and the whole **"Unanswered" tab** (grouping
  model — `ws.listImprovements` vs clustering). Unanswered stays on mock `DATA`.

## Pending wiring (ask "what's pending wiring" and I'll read this)

Items intentionally left on mock / commented, waiting to be wired to the API.

| Item | Page / component | Intended source | Notes |
|------|------------------|-----------------|-------|
| **Questions per day** (chart) | Overview · `PatientEnquiriesCard` | `ws.getDailyUsage(days)` → `series[].questions` | Repurposed card; chart still renders mock `DATA.enquiries.chartData`. |
| ~~**When visitors talk to Orb**~~ | Overview · `WhenVisitorsTalkCard` | `ws.getTraffic({days})` | ✅ **WIRED** (2026-12-15) — see below. |
| **Day-summary chip** | Overview · `PatientEnquiriesCard` | `ws.getDailyUsage` (derived) | Commented out; re-add as questions-based summary (this week vs last). |
| **Answered by Orb** (StatCard) | Overview | `ws.getDailyUsage` (aiAnswers ÷ questions) | **Commented out** (2026-12-15); was hardcoded "87%". |
| **Cost per enquiry** (StatCard) | Overview | TBD (usage/leads) | **Commented out** (2026-12-15); was hardcoded "₹65". |
| **What visitors ask** | Overview · `WhatVisitorsAskCard` | TBD (top questions/intents) | **Commented out** (2026-12-15); was mock list. |
| **Header / footer** | Overview | `ws.*` (live status, usage, plan) | Still mock. |
| **Escalation config** | Tickets · `EscalationConfig` | `ws.getEscalation` / `ws.saveEscalation` | ✅ **WIRED** (2026-12-15, React Query). |
| **Tickets · "Asked for a person"** | Tickets · `TicketList`/`PersonDetail` | `ws.listTickets` (kind `human_request`) | ✅ **WIRED** (2026-12-15, available fields only). |
| **Tickets · "Unanswered" tab** | Tickets · `TicketList`/`UnansweredDetail` | `ws.listImprovements` (grouping TBD) | Still mock — **decision pending** (grouping model). |
| **Tickets · person extras** | Tickets · `PersonDetail` | `ws.getSession` (transcript) | Pending — language/prefers not available at all. |

Deferred to **Sprint 2** (not "pending wiring" yet): Knowledge Readiness + Needs you (top row), Visit→booking funnel + When visitors talk (bottom row).

---

## Sprint 2 — Leads · Tickets · Knowledge · Overview · Install — 2026-12-21

Most of the "pending wiring" above is now done. Decisions made this pass:

- ✅ **Overview fully wired** (2026-12-21). Top row is now **one row of three**: the four stat tiles (`OverviewStats`, `ws.getDailyUsage` + `ws.listDocuments`/`listTickets`), the **Deployed-readiness** card (`ws.getReadiness`, read-only meters per `tenant.botPreference` — no switcher, "Review in Knowledge" CTA), and the **Setup checklist** (derived from docs + API keys). Hero title now reads `tenant.botPreference`; the static header **"Live" text was removed** (the live state is the hero pill). Footer + branch filter stay commented (plan-usage has no endpoint; no multi-branch data).
- ✅ **Knowledge top-level tabs added** (2026-12-21): Documents · **Product catalog** · **Website sync** · **Improvements**. Catalog = CSV upload + full `.xlsx` sheet/column-mapping wizard + per-item CRUD (`ws.getCatalog`/`listProducts`/`uploadCatalog`/`importCatalogXlsx`/`add|update|deleteProduct`). Website sync = `ws.getCrawlSource`/`saveCrawlSource`/`syncCrawlSource`/`listCrawlRuns`/`getCrawlRun`. Improvements = `ws.listImprovements` as an **ungrouped per-conversation miss list** with "add to knowledge" Text/Upload shortcuts (no session drawer — chosen scope).
- ✅ **Knowledge source tabs wired to real `origin`** (2026-12-21). Replaced the `sourceUrl`-based guess (which made Files == Written) with `originOf(d) = d.origin || (sourceUrl ? 'website' : null)`; tabs are All / Website / Files / Written / Product catalog / Not labelled (last two appear only when present). Row leading icon now varies by origin (globe/file/pen/grid).
- ✅ **Knowledge editable bot-scope** (2026-12-21). Added a "Used by" select (AUTO/BOTH/SUPPORT/SALES) to the Write/Edit drawer, saved via `createDocument`/`updateDocument`. Row still shows the read-only "Used by" pill for non-AUTO docs.
- ✅ **Knowledge "Run training check"** (2026-12-21). Wired `ws.runReadinessAudit` into `KnowledgeReadinessCard` (Run / Check again / Run again by report+stale state); removed the dead `DATA.table` mock.
- ✅ **Tickets "Unanswered" tab restored** (2026-12-21) — **without** the grouping model. Decision: source it from the SAME `ws.listTickets` data, split by status — **Unanswered = `status: 'open'`** (needs an answer; `UnansweredDetail` composer → `ws.answerTicket`), **Asked for a person = `kind: 'human_request'`** (`PersonDetail`). The `listImprovements` grouped-cluster view is superseded by the Knowledge → Improvements section. Caveat: an answered non-human ticket shows in neither tab.
- ✅ **Leads detail drawer wired** (2026-12-21). Clicking a lead opens the real lead (`apiLeads.find(id)`): name, source+date subtitle, status select (`ws.updateLeadStatus`, labelled Booked/Not contacted over the API's CONTACTED/NEW), phone+email, AI summary rendered with its labelled lines (Intent / Key questions / Outcome / Follow-up actions), and a **"Where it went → Zoho CRM" row gated on `ws.getCrmStatus().connected`**. "Open conversation" **redirects to `/conversations`**. Dropped (no API): booking/branch, language. Added the **alert-recipients editor** (`ws.getNotifications`/`updateNotifications`). A `// TEMP` dummy-lead fallback is in for drawer checking — remove before shipping.
- ✅ **Install wired** (2026-12-21). Snippets now use the shared `embedSnippet(slug, apiKey, bot)` helper with the tenant's real `slug` and the `YOUR_API_KEY` placeholder (keys are shown once); status card wired to `ws.getInstallStatus()` with honest per-step done states. Replaces the hardcoded fake tenant-id/key snippet.

Still pending after this pass: **Actions** (full mock), **Conversations** (flip default off `dummy`), **Email** (RecentlySent mock); **Overview + Knowledge mobile** reflow. API-blocked items unchanged (see `docs/ORB_NON_API_DATA.md §1`).
