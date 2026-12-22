# Orb Page Completion Tracker

Tracks **Orb-related pages only** (onboarding/auth + Orb console). A page is
**Completed** only when **all three** of the following are done; otherwise it is
**Pending**:

1. **Desktop** — desktop version built and working.
2. **Mobile** — mobile responsiveness done (per `ORB_RESPONSIVE_TRACKER.md`).
3. **Real API data** — page shows real data from the backend (`lib/api.js`),
   not hardcoded / mock / sample data.

Sources: desktop & mobile status from `ORB_RESPONSIVE_TRACKER.md`; API status
from a code audit of each page + its `components/orb/*` children (which
`api.*` / `ws.*` functions they call vs. hardcoded `DATA` objects).

## Legend
- ✅ Done
- 🟡 In progress / partial
- ⬜ Not started
- **Completed** = Desktop ✅ **and** Mobile ✅ **and** API ✅

---

## Summary

| | Count |
|---|:---:|
| **Total Orb pages** | 14 |
| ✅ **Completed** (all three done) | **9** |
| 🟡 **Pending** (one or more missing) | **5** |

**Pending because of API (mock/partial data):** 3 of 14 pages.
- **Partial API** (some cards/tabs real): 2 pages — Conversations, Email.
- **Full mock** (no API at all): 1 page — Actions.

**Pending because of mobile only (API now ✅):** 2 pages — Overview, Knowledge.

_Last updated 2026-12-22: added `/integrations` (Orb translation of the dashboard Integrations page — Zoho CRM, HubSpot, Helpdesk, Google Sheets, Webhooks), fully wired to the same `ws.*` APIs._

---

## A. Onboarding / Auth

| Page | Route | Desktop | Mobile | Real API | Status |
|------|-------|:-------:|:------:|:--------:|:------:|
| Sign in | `/orb-signin` | ✅ | ✅ | ✅ | ✅ **Completed** |
| Reset password | `/orb-forgot-password` | ✅ | ✅ | ✅ | ✅ **Completed** |
| Register wizard | `/orb-register` | ✅ | ✅ | ✅ | ✅ **Completed** |

## B. Orb Console

| Page | Route | Desktop | Mobile | Real API | Status |
|------|-------|:-------:|:------:|:--------:|:------:|
| Overview | `/overview` | ✅ | 🟡 | ✅ | 🟡 **Pending** (mobile) |
| Knowledge | `/knowledge` | ✅ | 🟡 | ✅ | 🟡 **Pending** (mobile) |
| Actions | `/actions` | ✅ | ✅ | ⬜ mock | 🟡 **Pending** |
| Test Orb | `/testorb` | ✅ | ✅ | ✅ | ✅ **Completed** |
| Install | `/install` | ✅ | ✅ | ✅ | ✅ **Completed** |
| Conversations | `/conversations` | ✅ | ✅ | 🟡 partial | 🟡 **Pending** |
| Tickets | `/tickets` | ✅ | ✅ | ✅ | ✅ **Completed** |
| Leads | `/leads` | ✅ | ✅ | ✅ | ✅ **Completed** |
| Usage | `/usage` | ✅ | ✅ | ✅ | ✅ **Completed** |
| Email | `/email` | ✅ | ✅ | 🟡 partial | 🟡 **Pending** |
| Integrations | `/integrations` | ✅ | ✅ | ✅ | ✅ **Completed** |

---

## Pending pages — what's left per page

| Page | Mobile | API (what's left) |
|------|--------|-------------------|
| **Overview** | 🟡 reflow pass in progress | **API done.** Hero (`tenant.botPreference` + live pill), 4 stat tiles, Deployed-readiness (`ws.getReadiness`), Setup checklist, Questions-per-day (`ws.getDailyUsage`) and the traffic heatmap (`ws.getTraffic`) are all real. Only API-blocked / by-design items remain: footer plan-usage (no endpoint), branch filter (no multi-branch data), readiness is read-only. |
| **Knowledge** | 🟡 in progress | **API done.** 4 tabs wired: Documents (`ws.listDocuments`, source tabs by real `origin`, editable bot-scope, delete), readiness with "Run training check" (`ws.getReadiness` / `ws.runReadinessAudit`), Product catalog (CSV + XLSX import + CRUD), Website sync (`ws.getCrawlSource` / `syncCrawlSource` / `listCrawlRuns`), Improvements (`ws.listImprovements`). Remaining: category filter (vs source tabs) and "Outdated" badge (no API signal). |
| **Actions** | ✅ | **Full mock** — hardcoded `DATA` (templates, integrations, actions). Toggles are local state only; no API. |
| **Conversations** | ✅ (dummy mode) | **Partial** — `real` mode uses `ws.listSessions()` / `ws.getSession()` (`RealConversations`); the page still **defaults to the `dummy` toggle** over hardcoded `DATA`. Flip the default to real to finish. |
| **Email** | ✅ | **Partial** — `RecentlySentTable` uses hardcoded `DATA`; `EmailsCard` / `SenderCard` own their form state, no page-level API read. |

---

## Completed pages (all three ✅)
1. `/orb-signin` — `api.clientLogin()`, `api.clientMe()`
2. `/orb-forgot-password` — `api.requestPasswordReset()`, `api.resetPassword()`
3. `/orb-register` — `sendSignupOtp()`, `completeRegistration()` via onboarding hooks
4. `/testorb` — `ws.getFaqs()`, `ws.getReadiness()`, `ws.listDocuments()`, `ws.chat()`
5. `/install` — `ws.getInstallStatus()`, snippets via `embedSnippet(slug, …)`, keys via `ws.listApiKeys()` / `createApiKey()` / `revokeApiKey()`
6. `/tickets` — `ws.listTickets()` (Unanswered = open, Asked-for-a-person = human_request) + `ws.answerTicket()`, escalation `ws.getEscalation()` / `saveEscalation()`
7. `/leads` — `ws.listLeads()`, `ws.updateLeadStatus()`, drawer summary + `ws.getCrmStatus()`, alert recipients `ws.getNotifications()` / `updateNotifications()`
8. `/usage` — `ws.getUsage()`, `ws.getDailyUsage()`
9. `/integrations` — Zoho CRM (`ws.getCrmStatus` / `connectCrm` / `disconnectCrm`), HubSpot (`getHubspotStatus` / `connectHubspot` / `disconnectHubspot`), Helpdesk (`getHelpdesk` / `connectHelpdesk` / `disconnectHelpdesk` / `setHelpdeskEnabled`), Google Sheets (`getSheetsSync` / `connectSheets` / `disconnectSheets` / `saveSheetsSettings`), Webhooks (`listWebhooks` / `createWebhook` / `updateWebhook` / `testWebhook` / `rotateWebhookSecret` / `deleteWebhook` / `listWebhookDeliveries`)

> Note: `/leads` carries a `// TEMP` dummy-lead fallback for drawer checking — remove before shipping.

---

### Scope notes
- Non-Orb legacy pages (`/dashboard/*`, `/admin/*`, `/login`, `/register`, `/knowledge` legacy, etc.) are **out of scope** for this tracker.
- Preview/sandbox pages (`/orb-preview`, `/orb-charts`) are **out of scope** (not product screens).
- "Desktop ✅" means the screen is built and functional on desktop — it does **not** imply its data is real; see the API column.
