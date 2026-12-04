# Orb — Non-API / Missing-Data Items

Where the Orb UI (desktop or the mobile Figma) shows information or behaviour that the
current **API / data layer doesn't provide**. The frontend is built; these items wait on
the backend. Keep this list in sync as endpoints land.

> Companion to `apps/web/ORB_RESPONSIVE_TRACKER.md` (§B.1). Flagged on the Figma canvas
> where noted.

---

## 1. Blocked without data (API doesn't supply it)

| Screen | Figma / UI shows | What's missing in the API/data | Needed from backend |
|--------|------------------|--------------------------------|---------------------|
| **Test Orb** (4A) | Each source's **type / page count** — "11 pages", "PDF, 2 pages", "Written entry" | The document record has `category` + `content` only — no file type or page count. | Add `type` (website/file/written) + `pageCount` to the document/source payload. |
| **Test Orb** (4A) | **"No matching knowledge"** Orb reply + an **"Add this answer"** button | The chat response doesn't flag a no-match turn, and there's no add-answer-from-chat flow. | Chat API to return a `noMatch` flag; an endpoint to create a doc from the asked question. (Figma note: frame `1275:11393`.) |
| **Knowledge** (2B.4) | Scan "Added" toast with **Undo** | No "undo last add" endpoint; the just-added docs get fresh IDs, so Undo can't reverse them. | A batch/undo delete for the last add (or return the created IDs so the client can delete them). |
| **Onboarding** (0G / 0H) | Exact copy — "you've already started" note; OTP **tries-left** and resend **countdown** | Relies on `err.data.code` + `attemptsLeft` / `retryAfter`; the UI degrades to a generic notice if absent. | `requestOtp` / `verifyOtp` to return `code`, `attemptsLeft`, `retryAfter`. |
| **Reset password** (0M) | "…you'll stay signed in here" | `resetPassword` doesn't return a session, so the UI routes to sign-in instead. | `resetPassword` to return a client token to keep the user signed in. |

---

## 2. Pages still on mock data (not wired to the API)

These render from hardcoded `DATA` constants, not live endpoints (by design — "swap for an
API/state source later"). Layout/responsive work is done; the data wiring is pending.

| Page | File | State |
|------|------|-------|
| **Overview** | `pages/overview/index.js` | Whole page is mock (`DATA`) — "To wire real data later, replace the `DATA` constant". |
| **Actions** | `pages/actions/index.js` | Mock (`DATA`) — actions/templates/integrations are placeholders; on/off is local state only. Edit/delete not wired. |
| **Knowledge** | `pages/knowledge/index.js` | Table + readiness are **wired** to the real workspace API; the add-knowledge flows (scan/upload/write) are wired; delete is wired. |
| **Test Orb** | `pages/testorb/index.js` | Chat, FAQs, readiness and sources are **wired** to the real API; only the two items in §1 are blocked. |

---

## 3. Notes
- Items in §1 are **backend dependencies** — the UI handles their absence gracefully (generic
  copy, hidden affordance, or routes elsewhere).
- When an endpoint lands, remove the row here and in `ORB_RESPONSIVE_TRACKER.md` §B.1, and wire
  the UI (most already have the prop/slot ready).
