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
| **Total Orb pages** | 13 |
| ✅ **Completed** (all three done) | **4** |
| 🟡 **Pending** (one or more missing) | **9** |

**Pending because of API (mock/partial data):** 9 of 13 pages.
- **Partial API** (some cards/tabs real): 7 pages — Knowledge, Install, Conversations, Email, **Tickets**, **Overview**, **Leads**.
- **Full mock** (no API at all): 2 pages — Actions, Usage.

**Pending because of mobile:** 2 pages (Overview, Knowledge = in progress). *(Leads + Usage mobile done 2026-12-14.)*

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
| Overview | `/overview` | ✅ | 🟡 | 🟡 partial | 🟡 **Pending** |
| Knowledge | `/knowledge` | ✅ | 🟡 | 🟡 partial | 🟡 **Pending** |
| Actions | `/actions` | ✅ | ✅ | ⬜ mock | 🟡 **Pending** |
| Test Orb | `/testorb` | ✅ | ✅ | ✅ | ✅ **Completed** |
| Install | `/install` | ✅ | ✅ | 🟡 partial | 🟡 **Pending** |
| Conversations | `/conversations` | ✅ | ✅ | 🟡 partial | 🟡 **Pending** |
| Tickets | `/tickets` | ✅ | ✅ | 🟡 partial | 🟡 **Pending** |
| Leads | `/leads` | ✅ | ✅ | 🟡 partial | 🟡 **Pending** |
| Usage | `/usage` | ✅ | ✅ | ⬜ mock | 🟡 **Pending** |
| Email | `/email` | ✅ | ✅ | 🟡 partial | 🟡 **Pending** |

---

## Pending pages — what's left per page

| Page | Mobile | API (what's mock) |
|------|--------|-------------------|
| **Overview** | 🟡 reflow pass in progress | **Partial** — Sprint 1 renders **two cards only** (rest commented out per `ORB_INTEGRATION_DECISIONS.md`). "When visitors talk to Orb" uses real `ws.getTraffic()`; "Questions per day" (`PatientEnquiriesCard`) still mock `DATA.enquiries`. |
| **Knowledge** | 🟡 in progress | **Partial** — table `ws.listDocuments()` + readiness `ws.getReadiness()` are real; `AddKnowledgeCard` / some drawer bits still placeholder. |
| **Actions** | ✅ | **Full mock** — hardcoded `DATA` (templates, integrations, actions). Toggles are local state only; no API. |
| **Install** | ✅ | **Partial** — `KeysCard` wired to `ws.createApiKey()` / `ws.revokeApiKey()`; `InstallStatusCard` + `SnippetsCard` are mock. |
| **Conversations** | ✅ (dummy mode) | **Partial** — `real` mode uses `ws.listSessions()` / `ws.getSession()` (`RealConversations`); default `dummy` mode renders hardcoded `DATA`. Mobile pass covered the dummy mode only. |
| **Tickets** | ✅ | **Partial** — "Asked for a person" tab uses real `ws.listTickets()` + answer composer `ws.answerTicket()`; `demoTickets` is a preview fallback only when the API returns none. "Unanswered" tab still mock `DATA.unanswered`. |
| **Leads** | ✅ done | **Partial** — the **list** is real: `ws.listLeads({ status })` with New/Contacted status filter and All / From chat / Consultancy-form tabs (trimmed to what the backend has; booking/branch/date-range dropped). The **detail drawer** still renders mock `DATA.leadDetail` — wire with `ws.getSession()` + `ws.updateLeadStatus()` next. |
| **Usage** | ✅ done | **Full mock** — hardcoded `DATA` (figures, spend chart, by-day table). No API. *(only API blocker left)* |
| **Email** | ✅ | **Partial** — `RecentlySentTable` uses hardcoded `DATA`; `EmailsCard` / `SenderCard` own their form state, no page-level API read. |

---

## Completed pages (all three ✅)
1. `/orb-signin` — `api.clientLogin()`, `api.clientMe()`
2. `/orb-forgot-password` — `api.requestPasswordReset()`, `api.resetPassword()`
3. `/orb-register` — `sendSignupOtp()`, `completeRegistration()` via onboarding hooks
4. `/testorb` — `ws.getFaqs()`, `ws.getReadiness()`, `ws.listDocuments()`, `ws.chat()`

---

### Scope notes
- Non-Orb legacy pages (`/dashboard/*`, `/admin/*`, `/login`, `/register`, `/knowledge` legacy, etc.) are **out of scope** for this tracker.
- Preview/sandbox pages (`/orb-preview`, `/orb-charts`) are **out of scope** (not product screens).
- "Desktop ✅" means the screen is built and functional on desktop — it does **not** imply its data is real; see the API column.
