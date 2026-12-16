# Orb Responsive Design Tracker

Single source of truth for making every **Orb-specific** screen responsive
(onboarding/signup flow + Orb console). Updated as work progresses.

> **Governing design reference:** `08_Orb_Console_Mobile_Design_System.md` — the mobile
> design system (principles, breakpoints, grid/spacing, type scale, touch targets,
> navigation, and the desktop→phone patterns table) extracted from Figma `1067:2653`.
> Build every mobile screen against it.

## Ground rules (agreed approach)

1. **Responsive = layout/CSS only.** No existing functionality on any Orb screen
   may change — API calls, wizard state, auth/session handling, routing,
   drawers/modals, form submission must all behave exactly as before.
2. **No new/forked pages.** Make responsive changes *in the existing file*.
   Never create a separate "mobile" version of a screen.
3. **Figma-driven.** Each screen is made responsive to match the responsive
   Figma design provided for it. Record the Figma node/link per screen below.
4. **Shell is already responsive.** `components/shell/OrbShell.js` already handles
   the chrome: desktop = fixed 232px rail; `<lg` = top bar + hamburger drawer.
   So most work is the *content* inside `<main>`, not the navigation.
5. **Breakpoints.** Tailwind defaults as used in the shell today: base = mobile,
   `lg` (1024px) = desktop. Confirm tablet (`md`) handling against each Figma.
6. **Mobile-first, tablet later.** The Figma links provided are for the **mobile**
   layout. Implement mobile now. **Tablet** behavior is deferred — a separate
   decision to be made later; do not guess tablet layout in the meantime.
7. **Diff-check STOP gate (before implementing each screen).** Compare the current
   Orb screen against its mobile Figma. If the current screen shows **extra
   information / elements not present in the Figma mobile design** (or the reverse
   — Figma shows content the current screen lacks), **STOP**. Do not drop, hide, or
   add anything on assumption. Surface the discrepancy, get a decision on how to
   handle it, then proceed. Record the decision in the screen's Notes.
8. **Content/copy mismatch → ASK, never reconcile silently.** The mobile Figma
   frames use **patient / clinic-specific sample content** (e.g. "patient",
   "clinic", "About your clinic", "Fertility & IVF clinic", patient FAQs). The
   desktop build uses **generic, multi-vertical copy** (e.g. "company", "Business
   category"). This copy does **not** match. Responsive work must NOT change text
   to match the mobile sample — and must NOT change the mobile intent to match
   desktop either. **Whenever the mobile Figma content/copy differs from the
   existing desktop content, STOP and ask the user** how to reconcile before
   touching any wording. Responsive = layout only; copy changes are a separate,
   user-approved decision.
9. **Desktop ⇄ mobile parity (applies to ALL work, not just the responsive pass).**
   Any change we make or plan on a **desktop** Orb screen — a new feature, card,
   toggle, section, field, or layout change — **must also be implemented on the
   mobile** screen in the same change. Never ship a desktop-only (or mobile-only)
   addition. New components are built responsive from the start (mobile + desktop),
   with new elements gated via `lg:`/mobile variants so both breakpoints are covered.

## Status legend
- ⬜ Pending — not started
- 🟡 In progress
- ✅ Done — matches Figma, functionality verified
- ➖ N/A — preview/sandbox, not part of product responsive scope

---

## A. Onboarding / signup flow
Shell: `components/orb/auth` (`OrbAuthShell`, `OrbStepTracker`, `OrbFormCard`).
Figma board: "0 · Signup and onboarding" (595:1824).

Figma file key `apkG81U1gfislOJsKjOmyG`. Mobile frames provided 2026-12-03.

| Screen | Route / Component | File | Status | Figma node | Notes |
|--------|-------------------|------|:------:|-----------|-------|
| Sign in | `/orb-signin` | `pages/orb-signin.js` | ✅ | `1084-11467` (0K) | Mobile reflow. Added **"Forgot your password?"** link → `/orb-forgot-password`. Card header hidden on mobile (`hideHeaderOnMobile`). Copy kept generic vs Figma's clinic wording. |
| Reset password | `/orb-forgot-password` | `pages/orb-forgot-password.js` | ✅ | `1084-11711` (0M) | **New Orb page.** 3 steps (email → code+new-pw → done) over existing `requestPasswordReset`/`resetPassword` API. Per 0M: single Code input (not OTP boxes), no confirm field. Steps 1 (email) & 3 (done) have no Figma — built to the DS. "Stay signed in here" honoured only if the reset API returns a token (else → sign-in). Legacy dark `/forgot-password` untouched (still used by legacy `/login`). |
| Wizard host | `/orb-register` | `pages/orb-register/index.js` | ✅ | — | Intro: big centred (desktop) → small in compact tracker (mobile). |
| 1a · Create account | step | `components/orb/register/CreateAccountStep.js` | ✅ | `1084-10408` | Mobile reflow. Info note un-boxed on mobile per Figma. |
| 1b · Enter code | step | `components/orb/register/EnterCodeStep.js` | ✅ | `1084-10483` | Mobile reflow. **Deferred:** resend cooldown timer (kept always-active link). |
| 2 · Company | step | `components/orb/register/CompanyStep.js` | ✅ | `1084-10555` | Mobile reflow. Back kept (Figma omits it) — stacked below Continue. Copy left as app's generic (Figma is clinic-vertical sample). |
| 3 · Knowledge | step | `components/orb/register/KnowledgeStep.js` | ✅ | `1084-10633` | Mobile reflow: "ways" become rows; char-count hidden on mobile. **Deferred:** per-entry Edit (kept Remove); source icons skipped. |
| 4 · Training & bots | step | `components/orb/register/TrainingStep.js` | ✅ | `1084-10789` | Mobile reflow. **Deferred:** per-bot gap chips + "+ Add". |
| 5 · Create workspace | step | `components/orb/register/ReviewStep.js` | ✅ | `1084-10919` | Mobile reflow: summary stacks. **Deferred:** Readiness row + yellow "under Ready" banner. |

**Deferred Figma features (reflow-only decision, 2026-12-03 — separate feature work):**
- OTP resend **cooldown timer** ("ask for a new code in 0:42").
- Knowledge per-entry **Edit** action + source icons.
- Training per-bot **gap suggestions** + "+ Add".
- Review **Readiness** summary row + yellow **"Both bots under Ready (80)"** banner.

> **Figma annotations added (2026-12-03):** the four deferred items above are flagged on the Figma canvas ("Orb Console · Mobile" page) as yellow "DEV NOTE — deferred in responsive pass" cards placed directly below each frame (nodes `1201:11392` OTP, `1201:11395` Knowledge, `1201:11398` Training, `1201:11401` Review). The Figma MCP can't post real comment-pins, so these are on-canvas text notes.

### Error / "can't continue" states (Figma 0G–0J) — built, conditional

Inline **"Needs you / Note"** states that are **hidden in the normal flow** and appear only when their trigger fires. Shared component **`components/orb/NoticeBox.js`** (tone `info` | `needs-you`, optional pill, **never red**); backend-error copy centralised in **`lib/onboardingErrors.js`** (`describeSignupError` branches on `err.data.code` / `err.status`). Verified: none render in the default page.

| Figma | Step | Trigger | Effect | Backend dependency |
|-------|------|---------|--------|--------------------|
| 0G `1084-11023` Email already started | CreateAccount | `describeSignupError` kind `account-exists` | Info note + CTA → **"Log in to continue"** (`/orb-signin?email=`) | Needs API error `code` ∈ {ACCOUNT_EXISTS, EMAIL_EXISTS, ALREADY_REGISTERED}; otherwise shows the generic notice |
| 0H `1084-11092` Code didn't match | EnterCode | `verifyOtp.error` | Needs-you box ("Not accepted") + tries-left | Tries-left needs `err.data.attemptsLeft`; resend **countdown still deferred** |
| 0I `1084-11181` Both bots off | Training | local `!sales && !support` | Needs-you box + **Continue disabled** | ✅ frontend-only |
| 0J `1084-11300` All one category | Knowledge | local `entries>1 && 1 category` | Needs-you **advisory** ("Check your categories"); Continue stays enabled | ✅ frontend-only |

Notes: replaced the ad-hoc `text-red-600` error text in CreateAccount/EnterCode with the yellow NoticeBox (DS compliance). Copy is kept generic (not the clinic-specific wording in the Figma sample). 0G/0H degrade gracefully to a generic notice until the API returns the codes/fields above.

**Shared changes made this pass (all desktop behaviour preserved behind `lg:`):**
- `Button`: added `onb`/`onbBack` sizes (48px full-width mobile → compact desktop).
- `Input`/`Textarea`/`Select` (md): 48px height + 16px text on mobile (no iOS zoom), desktop 38/13px at `lg`.
- `OrbAuthShell`: mobile white bg + 16px gutters + hairline top-bar border.
- `OrbStepTracker`: compact mobile variant (Step X of N + label + N-segment bar) / full desktop tracker.
- `OrbFormCard`: edge-to-edge flat on mobile, bordered card at `lg`; title → Montserrat 22 on mobile.

**Known refinements (not blocking):** mobile body/label text kept at the console scale (13/12px) rather than the Figma mobile scale (15/13px) to avoid forking the type system; tablet (`md`) left for the later decision.

**Verification:** dev server compiles clean (200, no errors); SSR markup confirmed for all responsive structures; desktop preserved by `lg:` gating. Live mobile screenshots not captured — the connected Chrome is on a different device than the local dev server.

## B. Orb console
Shell: `components/shell/OrbShell.js` (already responsive) via `orbLayout`.

| Screen | Route | File | Status | Figma | Notes |
|--------|-------|------|:------:|-------|-------|
| Overview | `/overview` | `pages/overview/index.js` | 🟡 | `1068-2653` (1A) | Mobile reflow pass: **Needs you first** (order swap), filters → **scrolling chip row** + mobile "Preview on your site" button, shared **`Card`** now 16px/r12 on mobile. Reuses existing cards (stack cleanly). **Deferred (Figma-only):** readiness **Support/Sales segmented toggle (86/92)** not in current card. Charts rely on recharts responsive width. **Visual check pending** (page is auth-gated; couldn't screenshot via remote browser). |
| Knowledge | `/knowledge` | `pages/knowledge/index.js` | 🟡 | `1069-4764` (M2 board) | **In progress** (big multi-screen). ✅ Keystone: shared **`Drawer`** now full-screen sub-page on mobile (Back+title, desc in body, bottom bar + safe area) → cascades to Scan/Upload/Write. ✅ **2A**: `KnowledgeTable` → stacked entry rows + ⋯; filter chip row; page gaps. ✅ **2B.9/2B.11**: `KnowledgeRowMenu` (menu + confirm delete) via `Sheet` (added `actionIcon`/`secondaryVariant`). ✅ **2B.4** toast (`Toast` common component, wired to scan add). ✅ **2B.1–2B.8** all three drawer footers → mobile (note above, full-size buttons); Upload shows "Browse files" on phones. The responsive Drawer gives every flow the full-screen sub-page shell. ✅ **Refinements (uncommitted — pending review):** **2B.3** category-picker `Sheet` (mobile chip → picker; native Select on desktop); **2B.10** edit-prefill — Write drawer edits an existing entry (prefill + `updateDocument`, "Edit entry" / "Save changes"); **2D** full-width **`Segmented`** Support/Sales switcher with both scores on mobile (Select on desktop; added `fullWidth` to Segmented); **delete** wired to `ws.deleteDocument` + invalidate + toast. Toast made generic (message + optional action). **Still open:** scan toast **Undo** action (UI only — would need an undo-last-add endpoint). |
| Actions | `/actions` | `pages/actions/index.js` | ✅ | `1072-4209` (3A) | Mobile reflow (reference only, not a copy). **Your actions first** on mobile (order swap); `ActionsTable` → stacked blocks (title+toggle, triggers, effect, stat); `TemplatesCard` → list rows (tiles on desktop); `IntegrationsCard` already flex-rows; `EditActionDrawer` inherits the responsive Drawer. **Kept the current reduced data** — did NOT copy the Figma's fuller sample (6 actions/6 templates/4 destinations, extra pills, "Patient enquiries this week" footnote). |
| Test Orb | `/testorb` | `pages/testorb/index.js` | ✅ | `1072-4923` (4A) | Built to the Figma. Intro → plain text + full-width button (Banner on desktop). Readiness: **Support/Sales segment (both scores)** + **score ring** (`OrbGauge`) + "what to add" **+ icons**. Chat: **language-only** toggle (bot moved to readiness), **image-attach hidden on mobile**. Sources: "FAQ is read first…" note. ⚠️ Readiness ring/segment + bot-toggle move apply to **desktop too** (now consistent with Overview/Knowledge readiness). **Blocked without data — see below.** |
| Install | `/install` | `pages/install/index.js` | ✅ | `1073-5435` (M5: 5A–5D) | Matched the Figma. **Keystone:** shared **`Modal`** now a **bottom sheet on mobile** (drag handle, slide-up, safe-area footer) → the key flow (5C/5D) + all modals. `KeysCard` → **stacked key blocks** on mobile (table on desktop), revoke/edit preserved. Snippet "make a key" + "Email support" buttons full-width below on mobile; `InstallStatusCard` "Updates…" moves below the note; code blocks already scroll sideways (`CodeBlock`). **No extra data on mobile** — faithful reflow; minor copy deltas in the key dialog (Name/Label, "Make key"/"Issue key") kept as the current wording. |
| Conversations | `/conversations` | `pages/conversations/index.js` | ✅ | `1073-5780` (M6: 6A/6A.2) | Desktop two-pane → mobile **list screen → detail screen with Back** (`6A` splits into `6A.2`). `openId` state toggles list/detail on mobile; `ConversationList`/`ConversationDetail` already flex-based. `ConversationDetail` gets a **Back** header + the two actions as a full-width row on mobile. Filter tabs → scrolling chip row. Desktop unchanged (`lg:` gated). *Note:* only the **dummy** design mode made responsive; the "Real" (API) mode (`RealConversations`) not yet. |
| Tickets | `/tickets` | `pages/tickets/index.js` | ✅ | `1074-5721` (M7: 7A/7A.2/7B/7B.2) | Faithful reflow — **no extra data** (diff-checked all 4 frames). Both tabs use the Conversations **list screen → detail screen with Back** pattern (`openId` state, reset on tab switch); tab chips → scrolling row. `UnansweredDetail` (7A.2): **"Add the answer" composer promoted to top** on mobile (needs-you-first; rendered twice, shared state, one visible), Back header, "Mark as done" + "Open in Leads" + "Save to knowledge" full-width, contacts grid stacks (name/contact over date). `PersonDetail` (7B.2): Back header, actions (Open conversation + Mark as contacted) → full-width row on mobile. **Chose inline full-width actions over Figma's pinned bottom bar** (consistent with Conversations; avoids overlapping the global `OrbTabBar`). **Declined (per ask):** reach-row Call/Email tap-actions, header ⋯ overflow menu. Desktop unchanged (`lg:` gated). |
| Leads | `/leads` | `pages/leads/index.js` | ✅ | `1074-5783` (list) / `1074-6043` (detail) | Faithful reflow — **no extra info** (diff-checked both frames; same fields/copy, same clinic sample data as the build). **List:** `LeadsTable` → borderless **stacked rows** on mobile (name + status pill / asked-for / contact / when · language · page), 5-col table restored at `lg:`; the date/branch/**status** `Select`s → a **scrolling filter row** (status moved up out of the table header on mobile; stays in the table header on desktop); tab chips → scrolling row; "Load more" full-width. **Detail:** already matches the existing `LeadDrawer` 1:1 via the responsive `Drawer` (full-screen sub-page + Back + safe-area footer); sections → **bordered cards** on mobile (plain on desktop), footer "Open conversation"/"Mark as showed up" fill the bar. **Deferred (per ask):** list header **export/download icon** (Figma-only, not in the desktop build — needs an export-leads endpoint). **Declined:** detail header **⋯ overflow menu** (no defined actions; consistent with Tickets). Desktop unchanged (`lg:` gated). *Verified:* dev compiles clean (200); SSR confirms both mobile + desktop row variants render. Live mobile screenshot not captured (local dev server unreachable from the connected Chrome). |
| Usage | `/usage` | `pages/usage/index.js` | ✅ | `1076-5509` (9A) | Faithful reflow. **Figures** already 2×2 on mobile (`grid-cols-2`) — gaps tightened. **Spend by day**: flex bars; inter-bar gap tightened (`gap-2 lg:gap-5`) so all 7 bars + ₹ labels fit. **By day table → stacked rows** on mobile (`ByDayTable`): day + "N conversations · ₹X each" (left) / spent + "saved ₹Y" (right); 5-col table + header row restored at `lg:`. **No field dropped** — "conversations" + "per conversation" just merge into one line per the Figma. Header `Select` stacks below on mobile. Card padding/gaps follow the responsive `Card`. **Decision (2026-12-14, approved):** per Figma the **Plan meter merges into the Reused answers card on mobile** (inline "Plan [bar] 26% used this month" + full-width "Plan & billing" button; the big "26%" display figure is omitted on mobile). **Desktop keeps the two separate cards unchanged** — `ReusedAnswersCard` renders the inline Plan block only `<lg`; the standalone `PlanCard` is `hidden lg:flex`. Desktop untouched (`lg:` gated). *Verified:* dev compiles clean (200); SSR confirms mobile stacked + desktop table variants and the merged Plan meter render. Live mobile screenshot not captured (local dev server unreachable from the connected Chrome). |
| Email | `/email` | `pages/email/index.js` | ✅ | `1076-5744` (10A) | Faithful reflow — **no extra info** vs the build (diff-checked all 3 cards + header in Figma; same copy, fields, rows). Cards stack one-column (desktop = Emails + Sender side-by-side); card padding → 16px/r12 mobile (`px-4`/`rounded-xl`, `lg:px-7`/`lg:rounded-2xl`), form inputs already 48px/16px. **Keystone:** `RecentlySentTable` → **stacked list rows** on mobile (email subject = headline, then To, then When + inline note; result pill top-right), 4-col table restored at `lg:`. Desktop unchanged (`lg:` gated). |

## B.1 Blocked without data (API doesn't provide it)
Figma shows information/behaviour the current API/data layer can't supply. Built the rest; these wait on the backend. Flagged on-canvas in Figma where noted.

> Full write-up (incl. what each needs from the backend, and which pages are still on mock data): **`docs/ORB_NON_API_DATA.md`**.

| Screen | Figma shows | What's missing in the API/data |
|--------|-------------|--------------------------------|
| **Test Orb** (4A) | Each source's **type / page count** — "11 pages", "PDF, 2 pages", "Written entry" | The document data has `category` + `content` only — no file type or page count. |
| **Test Orb** (4A) | **"No matching knowledge"** Orb reply + an **"Add this answer"** button | The chat API doesn't flag a no-match turn, and there's no add-answer-from-chat flow. (Figma note on frame `1275:11393`.) |
| **Knowledge** (2B.4) | Scan "Added" toast with **Undo** | No "undo last add" endpoint — the just-added docs get new IDs, so Undo can't reverse them. |
| **Onboarding** (0G/0H) | Exact copy — "already started" note, OTP **tries-left** / resend **countdown** | Depends on the API returning `err.data.code` + `attemptsLeft` / `retryAfter`; degrades to a generic notice if absent. |
| **Reset password** (0M) | "…you'll stay signed in here" | `resetPassword` would need to return a session token to keep the user logged in; otherwise routes to sign-in. |

## C. Shared chrome / components
| Item | File | Status | Notes |
|------|------|:------:|-------|
| Orb shell (rail + mobile drawer) | `components/shell/OrbShell.js` | ✅ | responsive; now also renders the bottom tab bar on mobile + reserves its space (content `pb` + `env(safe-area-inset-bottom)`) |
| **Bottom tab bar** | `components/shell/OrbTabBar.js` | ✅ | **NEW.** Figma `1068-2694` / `Mobile/Tab bar`. 4 tabs (Overview · Conversations · Tickets · Leads & bookings) using `MobileIcon`; active = dark on surface-base pill; Tickets yellow count badge; 56px + safe-area inset (no drawn home bar). Mobile only (`lg:hidden`). |
| Orb sidebar | `components/shell/OrbSidebar.js` | ⬜ | verify rail content on tablet/mobile drawer |
| Mobile top bar (Menu/Orb/**Search/Bell**) | `components/shell/OrbShell.js` | ⬜ | current mobile top bar is Menu+Orb only; DS wants Search + Bell added |

## D. Out of responsive scope (previews/sandboxes)
| Screen | Route | File | Status |
|--------|-------|------|:------:|
| Orb preview | `/orb-preview` | `pages/orb-preview.js` | ➖ |
| Orb charts | `/orb-charts` | `pages/orb-charts.js` | ➖ |

## E. Not yet designed/built
- **Team** console screen — sidebar item, no route yet.
- **Plan & billing** console screen — sidebar item, no route yet.

---

### Workflow per screen
1. Receive the **mobile** Figma link → record it in the table row.
2. **Diff-check (STOP gate):** compare the current screen against the mobile
   Figma. If the current screen has extra info/elements the Figma lacks (or
   vice-versa), STOP and get a decision before touching code. Record it in Notes.
3. Identify mobile breakpoint changes (stacking, reflow) — **content only**,
   reuse existing components/handlers. Do not change functionality.
4. Implement mobile layout with Tailwind responsive utilities in the existing
   file. Leave tablet (`md`) for the later decision.
5. Verify functionality unchanged at desktop + mobile widths.
6. Flip status to ✅ and note anything deferred (incl. tablet).
