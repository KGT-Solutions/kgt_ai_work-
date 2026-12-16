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

Deferred to **Sprint 2** (not "pending wiring" yet): Knowledge Readiness + Needs you (top row), Visit→booking funnel + When visitors talk (bottom row).
