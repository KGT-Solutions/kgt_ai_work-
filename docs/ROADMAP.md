# KGT Orb — Product Specifications & Roadmap

What KGT Orb does today, what it does not do yet, and the order in which the
remaining work should be built.

KGT Orb gives every company two AI chat assistants for its website — a **Support Bot**
and a **Sales Bot** — that answer only from that company's own knowledge. Three
features are **Subscription**; every other feature is **Basic** and included for every
company.

This document is the **product** view: the feature catalogue by plan tier, the state of
the Orb Console rebuild, and the roadmap. For the process view see [PROCESS_FLOW.md](PROCESS_FLOW.md); for the
engineering reference see [SPECIFICATIONS.md](SPECIFICATIONS.md) and
[DOCUMENTATION.md](../DOCUMENTATION.md).

*Platform facts describe commit `d6980d8` (17 December 2026) and were verified against
the code, not against earlier documentation. The test suite stands at 1,533 passing.
Front-end facts describe branch `ui-integration` at `b9210e1` (16 December 2026).
Roadmap sequencing is by dependency, not by date — see §14.*

## Contents

1. [Summary](#1-summary)
2. [How the plans work](#2-how-the-plans-work)
3. [Account and onboarding](#3-account-and-onboarding)
4. [Knowledge](#4-knowledge)
5. [The two assistants](#5-the-two-assistants)
6. [Widget, branding and keys](#6-widget-branding-and-keys)
7. [Leads, tickets and escalation](#7-leads-tickets-and-escalation)
8. [Conversations, insight and email](#8-conversations-insight-and-email)
9. [Integrations](#9-integrations)
10. [Guardrails and safety](#10-guardrails-and-safety)
11. [Subscription features](#11-subscription-features)
12. [Shipped but not switched on](#12-shipped-but-not-switched-on)
13. [The Orb Console — frontend rebuild](#13-the-orb-console--frontend-rebuild)
14. [Roadmap — how it is sequenced](#14-roadmap--how-it-is-sequenced)
15. [Roadmap — the nine workstreams](#15-roadmap--the-nine-workstreams)
16. [Known limitations](#16-known-limitations)

---

## 1. Summary

Three kinds of user: **KGT staff** in the admin console, **company owners** in the
dashboard, and **website visitors** in the chat widget. The platform is one API (Node,
Express, Prisma, PostgreSQL with pgvector), one Next.js app serving both the company
dashboard and the staff console, and one embeddable chat widget.

Every feature in this document falls into one of three tiers.

| Tier | What it means | Who controls it |
|---|---|---|
| **Basic** | Included for every company. Works straight away, or once the company configures it. | The company, from its dashboard |
| **Subscription** | Locked until KGT switches it on for that company. Off for every new company. | KGT staff first, then the company |
| **Platform** | A server-wide limit or default in `.env.docker`. No screen changes it. | Whoever runs the server |

There is **no billing in the code**. A subscription today is three switches KGT staff
turn on per company, after payment is handled outside the product. Automating that is
the second roadmap initiative.

The dashboard pages are Overview, Documents, Test bots, Instructions, Bot branding &
theme, API keys, Guardrails, Tickets, Leads & Summaries, Conversations, Usage, Email
settings and Integrations.

## 2. How the plans work

A subscription feature reaches a visitor only when **both** switches are on: KGT's
switch for that company, and the company's own switch.

- **KGT switch** — off unless staff turn it on. A new company has none of the three.
- **Company switch** — on unless the company turns it off. So once KGT turns a feature
  on, it is live straight away.
- **Result** — live only when both are on. The dashboard shows "not in your plan"
  separately from "you switched it off", so an upsell never looks like a bug.

The rule lives in exactly one file, `services/featureAccess.js`. Every enforcement
point reads its answer from there: the widget settings payload, voice transcription,
voice chat, and the photo check in the chat service. Entitlement fails **closed** (an
absent flag means off, because an unpaid feature must stay sold separately) and
preference fails **open** (an absent flag means on, so a settings row written before
these columns existed cannot silently disable something a company paid for).

## 3. Account and onboarding

| Feature | What it does | Set up | Tier |
|---|---|---|---|
| Self-serve signup | Wizard: account and email code, company details, bot choice, knowledge, training check, review. Creates the company, its first API key and a login. | Visitor opens `/register` | Basic |
| Staff-created company | KGT creates a company without a login (name, industry role, persona, confidence threshold). | Admin console, New company | Basic |
| Login and password reset | Dashboard login; a forgotten password is reset with an emailed code. | `/login`, `/forgot-password` | Basic |
| Bot choice | Support, Sales or both. With one bot, that bot uses all the knowledge and the training check judges only its role. | Wizard; later on Overview | Basic |
| Setup checklist | Live status on Overview and what is left to do. | Automatic | Basic |

## 4. Knowledge

| Feature | What it does | Set up | Tier |
|---|---|---|---|
| Website scan | Reads up to 12 pages, 2 levels deep, favouring About, FAQ, Pricing, Support and Contact. Strips menus and footers. Needs an authorisation statement, saved as consent. | Wizard, or Documents → Import | Basic |
| File upload | PDF, Word (.docx), .txt and .md up to 10 MB each; .zip up to 25 MB (max 40 documents). Split into sections by headings. | Documents → Upload | Basic |
| Written entries | Type or paste knowledge directly. | Documents → Write | Basic |
| Categories and "Used by" | Category (Company overview, FAQ, Policies/pricing/manuals) and bot scope (Auto, Both, Support, Sales). Auto sorts each section by keywords. | Documents, edit a document | Basic |
| Product catalog | CSV or XLSX import, or one item at a time. Products (name, SKU, price, image, link) become both knowledge and product cards in the chat. | Documents → Catalog tab | Basic |
| Sitemap sync | Syncs the whole site from its sitemap with a change report (added, updated, removed). | Documents → Sync tab | Basic |
| Training check | AI readiness score per bot over five areas, capped by how much usable text exists. Not Ready below 50, Moderate, Production Ready at 80 and above. A content hash marks a report stale once documents change. | Automatic in the wizard; on demand on Overview or Documents | Basic |
| Improvements | Questions the bots could not answer — misses, off-topic exclusions and partial gaps — with a shortcut to add the missing document. | Documents → Improvements tab | Basic |
| Starter questions | AI writes 2 to 3 sample questions per bot after the knowledge changes; used in Test bots and as follow-up chips in chat. | Automatic | Basic |
| Answer sources | Transcripts show "Answered from" (website, file, written, catalog) under each answer. | Automatic | Basic |

## 5. The two assistants

| Feature | What it does | Set up | Tier |
|---|---|---|---|
| Support Bot and Sales Bot | Two personas on one engine, with separate knowledge and different handoff rules. | Chosen at signup | Basic |
| Grounded answering | Hybrid retrieval — keyword search blended with meaning (pgvector) — then a confidence band decides whether to answer, hand off, or redirect an off-topic question. | Automatic | Basic |
| Partial answers | When the documents cover only part of a question, the visitor still gets the answer, and the uncovered part is recorded for Improvements. | Automatic | Basic |
| English and Hindi | The widget's language selector sets the reply language; without it the bot detects the language. Hindi works in Devanagari and in Latin letters. | Automatic; visitor picks in the widget | Basic |
| Instructions editor | Per bot: tone, style, length and free-text guidance. Can never override the locked rules (grounding, prices, safety). Version history with view and restore. | Instructions | Basic |
| Test bots | Support and Sales chats side by side, plus a view of which knowledge each bot uses. Test chats are never saved and create no leads or tickets. | Test bots | Basic |
| Answer cache | A repeated question from the same bot is served without a second AI call, and is invalidated the moment the knowledge changes. | Automatic | Basic |
| Confidence threshold | The Support Bot's answer line (default 40%). | KGT staff only | Basic |
| Persona and out-of-scope text | Extra tone rules, and the message shown for out-of-scope questions. | KGT staff only | Basic |

## 6. Widget, branding and keys

| Feature | What it does | Set up | Tier |
|---|---|---|---|
| API keys and embed | One script tag per bot (`data-bot="sales"` or `"support"`), or one widget with a toggle. Keys are stored only as hashes and can be revoked. | API keys: create a key, paste the snippet into the site | Basic |
| Theme studio | Scans the website for logo and colours, generates 3 designs with a live preview; upload your own logo; set the bot's display name. | Bot branding & theme | Basic |
| "Powered by KGT Orb" footer | Free switch to show or hide the footer strip. | Bot branding & theme | Basic |
| AI notice | "You are chatting with an AI assistant" is always shown and cannot be hidden. | Always on | Basic |

## 7. Leads, tickets and escalation

The rule that keeps the two streams apart lives in one file, `services/recordStream.js`:
the Sales Bot's follow-ups are **Leads**, the Support Bot's are **Tickets**, and a
question neither could answer is a **knowledge gap** that appears in Improvements for
both and files no record at all. It is enforced at creation, at the read endpoints and
in the UI, so a single missed call site cannot leak a record across.

| Feature | What it does | Set up | Tier |
|---|---|---|---|
| Connect form | In-chat form: "Book consultancy" on Sales creates a Lead; "Raise a ticket" on Support creates a Ticket. Name, email (required), phone, message. Duplicate submissions are merged. | Automatic | Basic |
| Smart trigger | Opens at once if the visitor asks for a person or a demo, or the bot cannot answer at all (outage, budget). Otherwise only after 2 visitor messages plus a 2nd unanswered question or clear buying intent; once per chat. A button in the widget stays available. | Automatic | Basic |
| Leads & Summaries | Leads newest first with bot and status filters, an AI summary (intent, key questions, follow-ups), full transcript, Mark contacted and an Email button. | Leads & Summaries | Basic |
| Tickets | Support tickets from the form and from handoffs, with the promised reply time saved on the ticket. | Tickets | Basic |
| Human escalation | Extra trigger words that force a handoff; business hours and timezone; reply-time text for inside and outside hours. | Tickets → escalation settings | Basic |

## 8. Conversations, insight and email

| Feature | What it does | Set up | Tier |
|---|---|---|---|
| Conversations | Every real visitor chat, with a side panel and "Summarize with AI" on demand. Chats can be paused and resumed. | Conversations | Basic |
| Usage | Conversations split into Sales, Support and other; questions, AI answers and estimated cost, cache savings, 7 to 90 day charts. Voice turns are tagged "Voice". | Usage | Basic |
| Traffic heatmap | "When visitors chat": a weekday-by-hour heatmap for 7 or 30 days in the company's timezone, with the busiest times and the share outside business hours. | Overview | Basic |
| Chat retention | Chats are kept for a fixed period (30 days by default), then removed. A lead keeps its own copy of the transcript. Companies cannot change the period. | Fixed by KGT (`CHAT_RETENTION_DAYS`) | Platform |
| Visitor confirmation | Thanks the visitor, confirms the request is logged, and recaps up to 3 answers from the chat. Never quotes what the visitor typed. At most one per address every 24 hours. | On by default; switch in Email settings | Basic |
| Team alerts | Emails the company's team about a new lead or a handoff to a person, with the visitor as Reply-To. Sent to the team email, else the signup email, else the dashboard users. | On by default; switches in Email settings | Basic |
| Send from your own mailbox | Connect Google or Microsoft (send-only, tokens encrypted) or your own SMTP server. Otherwise the platform mailbox is used. | Email settings | Basic |

## 9. Integrations

| Feature | What it does | Set up | Tier |
|---|---|---|---|
| Zoho CRM | Leads become CRM contacts, across every Zoho datacentre. | Integrations → connect Zoho | Basic |
| HubSpot | Creates or updates the contact, syncs status both ways, receives HubSpot's signed webhook. | Integrations → connect HubSpot | Basic |
| Helpdesk | One per company: Zoho Desk or Freshdesk. A chat handed to a person opens a real ticket there; the chat keeps working if the helpdesk is down. | Integrations → Helpdesk | Basic |
| Google Sheets | Adds a row per event to a chosen spreadsheet (default: new lead). | Integrations: connect Google, paste the sheet link, pick events | Basic |
| Webhooks | Signed JSON POST for new lead, new ticket and finished chat, with retries and a delivery log. The secret is shown once. | Integrations → Webhooks: add a URL, pick events | Basic |

## 10. Guardrails and safety

| Feature | What it does | Set up | Tier |
|---|---|---|---|
| Per-visitor rate limit | "N messages every X seconds" per device, with a custom message when the limit is hit. | Guardrails | Basic |
| Spam auto-pause | Checks a chat at the visitor's 2nd, 4th, 8th and 16th message and pauses it if it is spam. Off by default. | Guardrails | Basic |
| Country block | Hides the widget in chosen countries. A VPN gets round it, so it is a deterrent only. | Guardrails | Basic |
| Grounding and privacy | Answers only from company knowledge, ignores instructions hidden in documents, never shows confidence to visitors, keeps each company's data separate. | Always on | Basic |
| Spend guardrail | A monthly AI token budget per company; past it the bots stop calling the model and hand off to a person instead. | Server default; no screen sets the per-company value | Platform |
| Request-forgery protection | Every crawl target and redirect hop must resolve to a public address. The headless-browser tier routes through a loopback egress proxy with the same check, and runs only on the staff route. | Always on | Platform |

## 11. Subscription features

Locked for every new company until KGT staff switch them on.

| Feature | What the visitor gets | KGT switch | Company switch |
|---|---|---|---|
| Photo upload | Attaches a photo in the chat; the assistant reads it and answers about it. A server setting limits photos per chat. | Photo upload (`entImageUpload`) | `imagesEnabled`, Guardrails |
| Voice input | Microphone button; speech becomes text in the message box (English or Hindi detected). | Voice input (`entVoiceInput`) | `voiceInputEnabled`, Guardrails |
| Voice conversation | Speak and hear the reply: speech to text, an answer from the knowledge, then text to speech. Counted per month; Test bots use is not counted. | Voice conversation (`entSpeechToSpeech`) | `speechToSpeechEnabled` and a monthly minute limit, Guardrails |

## 12. Shipped but not switched on

Two features are fully built and tested but inert until a server flag is set. They are
listed separately because reading the catalogue alone would suggest they are running.

| Feature | Flag | Default | Effect while off |
|---|---|---|---|
| CRM push to Zoho and HubSpot | `CRM_SYNC_ENABLED` | off | A company can connect its CRM and see it as connected, but no lead is pushed. |
| Weekly sitemap refresh | `KNOWLEDGE_SYNC_ENABLED` | off | Sitemap sync works on demand; the automatic weekly re-crawl never runs. |

Both should be switched on deliberately, per environment, and the CRM one verified
against a sandbox account first.

Two integrations also carry **no automated test coverage**: HubSpot
(`hubspotAuth`, `hubspotSettings`, `hubspotSync`) and the helpdesk connectors
(`helpdeskClient`, `helpdeskSettings`, `helpdeskSync`). The helpdesk sync defaults
**on**, so it is live and unverified. Zoho CRM, by contrast, has five dedicated test
files. Closing that gap is cheap and should precede any new integration work.

## 13. The Orb Console — frontend rebuild

A complete new dashboard, the **Orb Console**, is in flight on branch
`ui-integration`: 28 commits, 156 files, **+9,160 lines**, building clean against the
current API. It is a rebuild rather than a restyle — a new design system, a new shell
and thirteen new pages on their own routes, alongside about a hundred components under
`components/orb/`, plus React Query, Headless UI and Recharts.

Both consoles ship side by side today: the legacy `/dashboard/*` pages are untouched
and still work. **Nothing has been cut over**, so the branch is additive and safe to
merge before every page is finished.

The branch carries its own trackers — `ORB_PAGE_COMPLETION_TRACKER.md`,
`ORB_INTEGRATION_DECISIONS.md` and `docs/ORB_NON_API_DATA.md` — which this section
summarises and reconciles against the code.

### 13.1 Where each page stands

A page counts as done only when all three are true: desktop built, mobile responsive,
and reading **real** API data rather than a hardcoded `DATA` constant.

| Page | Route | Desktop | Mobile | Real data | Status |
|---|---|:---:|:---:|:---:|---|
| Sign in | `/orb-signin` | yes | yes | yes | **Done** |
| Reset password | `/orb-forgot-password` | yes | yes | yes | **Done** |
| Register wizard | `/orb-register` | yes | yes | yes | **Done** |
| Test Orb | `/testorb` | yes | yes | yes | **Done** |
| Tickets | `/tickets` | yes | yes | yes | **Done**, with one tab dropped — see 13.2 |
| Knowledge | `/knowledge` | yes | partial | partial | Pending |
| Overview | `/overview` | yes | partial | partial | Pending |
| Install | `/install` | yes | yes | partial | Pending |
| Conversations | `/conversations` | yes | yes | partial | Pending |
| Actions | `/actions` | yes | yes | **none** | Pending |
| Leads | `/leads` | yes | yes | **none** | Pending |
| Usage | `/usage` | yes | yes | **none** | Pending |
| Email | `/email` | yes | yes | **none** | Pending |

**Five of thirteen are finished.** Every page is built and navigable on desktop; the
remaining work is almost entirely **data wiring**, not design. Only Knowledge and
Overview still have a mobile pass outstanding.

### 13.2 What is left, page by page

- **Actions, Leads, Usage, Email — no API at all.** Four pages render entirely from
  hardcoded `DATA` constants. Actions is the furthest from done: its on/off toggles are
  local state only, and edit and delete are not wired to anything. Leads and Usage are
  pure presentation over mock figures, and both have endpoints waiting for them
  (`listLeads`, `getUsage`, `getDailyUsage`), so they are the cheapest to finish.
  Email has no API import whatsoever.
- **Overview — one card of seven.** Only "When visitors talk to Orb" is live, on
  `ws.getTraffic()`. The rest of the page was deliberately **commented out** rather
  than deleted during Sprint 1: knowledge readiness, "Needs you", the visit-to-booking
  funnel, the "Answered by Orb" and "Cost per enquiry" stat cards, "What visitors ask"
  and the day-summary chip. Restoring them is the single largest wiring job on the
  branch.
- **Knowledge — mostly wired.** The document table, readiness and the scan, upload,
  write and delete flows all call the real API. The add-knowledge card and parts of its
  drawers remain placeholders, and the mobile reflow is unfinished.
- **Install — keys only.** Key issue, list and revoke are live; the install-status card
  and the embed-snippet card are still mock.
- **Conversations — two modes.** A `real` mode reads `ws.listSessions()` and
  `ws.getSession()`, but the page still defaults to a `dummy` mode over hardcoded data,
  and the mobile pass covered only that dummy mode.
- **Tickets — one tab removed.** The page now reads real tickets and real escalation
  settings, and reached that state by **deleting** the mock "Unanswered" tab rather
  than wiring it. `UnansweredDetail.js` is still in the tree, unused. The tab needs a
  grouping model decided first — `ws.listImprovements()` or clustering — before it can
  come back.
- **Two nav entries lead nowhere.** The sidebar already lists **Team** and **Plan &
  billing** with no link and no page behind them. They are the UI halves of §15.1 and
  §15.2, and the design anticipates both.

### 13.3 Backend work the UI is waiting on

Five items are blocked on the API, not on frontend effort. The UI degrades gracefully
in each case today, so none of them blocks a merge.

| What the UI wants to show | What the API lacks | Needed |
|---|---|---|
| A source's type and page count ("PDF, 2 pages") on Test Orb | the document record carries category and content only | `type` and `pageCount` on the document payload |
| A "No matching knowledge" reply with an "Add this answer" button | the chat response does not flag a no-match turn | a `noMatch` flag, and an endpoint to create a document from the asked question |
| Undo on the scan "Added" toast | no undo endpoint; new documents get fresh ids | return the created ids, or a batch undo |
| OTP tries-left and a resend countdown during signup | `requestOtp` / `verifyOtp` return neither | `code`, `attemptsLeft` and `retryAfter` on both |
| "You'll stay signed in here" after a password reset | `resetPassword` returns no session | return a client token |

### 13.4 Decisions still open

- **Cutover.** Both consoles currently ship. Someone has to decide when `/dashboard/*`
  is retired, and whether the Orb routes move under a prefix or take over the old paths.
- **Copy.** The mobile Figma uses clinic-specific sample wording ("patient", "clinic")
  while the desktop build is deliberately generic ("company"). The branch's own ground
  rules forbid reconciling this silently, so it needs a product decision.
- **Tablet.** Explicitly deferred. Mobile and desktop are implemented; the `md`
  breakpoint is unspecified and must not be guessed.

## 14. Roadmap — how it is sequenced

Nine workstreams remain: finishing the Orb Console (§13), then eight product
initiatives, taken from the team's feature document of 7 December 2026. They are
ordered here by **dependency**, not by date: no target quarters are assumed, because
none have been agreed. Sizes are relative (S / M / L), for sequencing only — they are
not estimates.

The ordering turns on one observation: **Team Access & Section Permissions underpins
five of the other seven.** Billing needs it so that regular staff can read Usage without
reaching recharge controls. WhatsApp notifications need it so that alerts reach
whoever owns that lead. Lead auto-assignment needs it so that a salesperson sees their
own queue and nothing else. Voice calling needs it to decide who may hear a call recording.
Custom intake forms need it to decide who may edit a form schema or read a field
marked sensitive. Building any of those first means building a half-permission model inside
each, then unpicking it.

| Phase | Workstream | Size | Depends on |
|---|---|---|---|
| 0 | **Orb Console completion** — data wiring (in flight) | M | — |
| 1 | Team Access & Section Permissions | M | — |
| 2 | Prepaid & Postpaid Billing | L | Phase 1 |
| 2 | Custom Intake Forms | M | Phase 1 (for restricted fields) |
| 3 | Analytics Dashboard | S | Phase 1 (for visibility rules) |
| 3 | Lead Scoring & Auto-Assignment | M | Phases 1 and 2 |
| 4 | WhatsApp Notifications & Action Approvals | M | Phase 1 |
| 5 | Customer Data Connection | L | — (own track) |
| 6 | AI Voice Calling | L | Phase 1; Phase 2 for wallet-metered minutes |

Phase 0 is already under way and is listed first because it is the only workstream
with code in flight, not because it blocks the others. It mostly does not: the four
fully-mock pages wire to endpoints that already exist, so that work can proceed beside
Phase 1. The exception is the two dead nav entries — **Team** and **Plan & billing**
have screens designed and no pages behind them, so their UI lands with §15.1 and §15.2
rather than before.

Phase 2 also holds two, for a different reason: billing and custom intake forms share
nothing, but intake forms have to land **before** Phase 3, because Lead Scoring and the
analytics funnel both read fields that the form defines. Build the scoring on today's
four fixed fields and it is rewritten as soon as a tenant adds a fifth.

Phase 3 holds two initiatives because they read the same data and land on the same
screens. Phase 5 is independent of the permission model and can run in parallel with a
separate pair of hands; it sits late only because it is large and carries the widest
security surface. Phase 6 is last because it is the only workstream that adds a
**channel** rather than a screen, and because its minute metering is cheaper to build
once a wallet exists than to build twice.

One sequencing consequence worth naming: every initiative from Phase 1 on now needs
**two** front ends, or a cutover decision first. Until `/dashboard/*` is retired,
anything new is either built twice or built only in the Orb Console while the legacy
pages fall further behind. Settling the cutover (§13.4) before Phase 1 starts is the
cheaper order.

## 15. Roadmap — the nine workstreams

### 15.0 Orb Console completion — Phase 0, size M, in flight

Finish wiring the new console's thirteen pages to the API, complete the two outstanding
mobile passes, and decide the cutover. Full detail in §13; the short version is that
every screen is built and five are finished, so this is data wiring rather than design.

**Order within the phase:** Leads and Usage first — both are pure presentation over
mock data with endpoints already waiting, so they are the cheapest two pages to
complete. Then Email and Install. Then Overview, which is the largest single job
because six of its seven cards were commented out rather than wired. Actions last of
the mock pages: it needs an actions API that does not exist yet, so it is the only one
of the four that is not purely frontend work. Knowledge and Conversations need
finishing rather than starting.

**Not included here:** the five backend items in §13.3, which are small and can land
whenever their owning area is touched, and the Tickets "Unanswered" tab, which needs a
grouping model decided before it is rebuilt.

### 15.1 Team Access & Section Permissions — Phase 1, size M

Lets the main account create logins (ID and password) for each team member and assign
access to specific dashboard sections — Improvements, Documents, Usage, Conversations,
Leads, Tickets — enforced on **both** the UI and the backend APIs, with hashed
passwords. Work is divided cleanly across a team without exposing every module to
everyone.

**Touches today:** `TenantUser` already exists and already carries hashed passwords, so
this is a role and permission layer over an existing account model, not a new one. The
enforcement point is `middleware/clientAuth.js` plus a per-section check on the 101
workspace routes; the dashboard gate is `components/shell/DashboardShell.js`, which
already builds the nav from a list.

**Why first:** three later initiatives assume a permission model exists.

**Front end:** the Orb Console sidebar already carries a **Team** entry with no page behind it (§13.2), so the navigation slot is designed and waiting.

### 15.2 Prepaid & Postpaid Billing — Phase 2, size L

Wallet with UPI and card recharge (Razorpay or Stripe), low-balance alerts, and monthly
postpaid invoicing. Supports budget flexibility, and with Phase 1 in place regular
staff can view Usage without seeing billing or recharge controls.

**Touches today:** this is the first money in the product, so most of it is new —
payment provider, wallet ledger, invoice generation, dunning. Two existing pieces meet
it: the per-company `monthlyTokenBudget` (already enforced in the chat engine, today
with no screen to set it) becomes the natural spend ceiling, and the three entitlement
switches stop being manual once a plan is attached to a payment.

**Front end:** as with Team, the sidebar already lists **Plan & billing** with no page
behind it.

**Note worth settling early:** today's plan model assumes payment is handled outside
the product and KGT flips switches by hand. Billing replaces that, so the admin
console's subscription tab needs to become a view of a plan rather than three free
switches — decide whether manual override survives.

### 15.3 Custom Intake Forms — Phase 2, size M

A form builder per company and per bot, so each team collects only the details it
actually needs. One form does not fit every business: a clinic, an import/export desk
and a SaaS sales team each need different details before a lead or ticket is useful.

- **Separate forms for Sales and Support**, edited independently — in chat, in the
  widget, on a handoff and in a post-call wrap-up.
- **Editable fields and rules:** add, reorder or remove fields; required or optional;
  text, email, phone, number, dropdown, date or checkbox.
- **Industry presets** to start from — Patient / Clinic Intake, Import-Export /
  Shipment Claim, Damage & Warranty RMA, B2B Sales Qualification — then tweak.
- **Clean mapping** into leads, tickets, Sheets, webhooks and CRM fields, with version
  tracking so older records stay readable.
- **Privacy:** fields can be marked restricted or PII, and Phase 1 governs who may edit
  a schema or read a sensitive submission.

**Touches today:** the widget is already schema-driven, which makes this smaller than
it sounds. `services/connectForm.js` builds the form as a list of
`{ name, label, type, required }` and the widget renders whatever that list contains —
the schema is simply hardcoded in `buildConnectForm` rather than stored per tenant. Two
forms already exist per bot, with their own titles and labels. A sandbox submission
already writes nothing, so owners can test a preset without creating records. For
version history, copy `TenantInstructionVersion`: append-only, with view and restore
already proven in the Instructions editor.

**What has to change:**

| Piece | Why |
|---|---|
| Somewhere to put the answers | `Lead` and `SupportTicket` have fixed columns — name, email, phone, message. A custom field has nowhere to go, so both need a JSON answers column beside the four that stay. |
| Email can stop being required | The lead dedupe key is `(tenantId, botType, sessionId, email)` and the visitor confirmation needs an address. A preset that drops email breaks both, so either email stays mandatory or the dedupe key changes. |
| Downstream mapping | CRM contact sync, Sheets rows and webhook payloads all carry the four fixed fields today. Each needs a mapping layer, and the webhook payload becomes a contract that changes per tenant. |

**Why Phase 2:** it needs only the permission model, so it can start with billing. It
should finish before Phase 3 — see §14.

### 15.4 Analytics Dashboard — Phase 3, size S

Funnel, unanswered rate, busy hours and a weekly digest. Turns chat, lead and ticket
data into operational metrics, and pairs with Improvements so the team knows which
knowledge gaps to fix first.

**Touches today:** the cheapest of the eight, because most of the data already exists.
`trafficInsights` already computes busy hours as a weekday-by-hour heatmap;
`conversationStats` and `usageStats` already aggregate volume and cost; Improvements
already derives the unanswered set. What is genuinely new is the funnel definition
(visitor → engaged → captured → contacted) and a scheduled digest mailer — and the
mailer can reuse the existing scheduler pattern from the retention and summary sweeps.

### 15.5 Lead Scoring & Auto-Assignment — Phase 3, size M

Hot / warm / cold scoring, round-robin assignment, and reminders on unanswered tickets.
Each sales or support member sees and handles only their assigned queue.

**Touches today:** `Lead` and `SupportTicket` need an assignee and a score; the lead and
ticket list endpoints need an "assigned to me" filter. Scoring inputs are already
captured — buying intent is detected by `engine/salesIntent.js`, engagement depth by
the session, and the connect form already records the visitor's own stated requirement.
Reminders need a sweep, same pattern as above.

**Wait for §15.3.** Scoring that reads only the four fixed form fields is rewritten the
day a tenant adds a fifth.

### 15.6 WhatsApp Notifications & Action Approvals — Phase 4, size M

Notifies owners on WhatsApp when a lead or ticket arrives, and lets them approve or act
from the message. Speeds up real-world follow-up, and with Phase 1 the notifications
align with who owns leads versus support tickets.

**Touches today:** the outbound side fits the existing event surface — `teamAlerts` and
the webhook dispatcher already fan out on new lead, new ticket and finished chat, so
WhatsApp becomes a third channel beside email and HTTP. The inbound side is new: a Meta
Cloud API webhook, signature verification, message templates and their approval
lead-time, and an action-token scheme so a reply can safely change a record.

### 15.7 Customer Data Connection — Phase 5, size L

Lets the bot answer personalised account, order and booking questions for verified
users instead of stopping at generic FAQs, with strict per-company and per-user
isolation. Via a merchant API or a CSV upload.

**Touches today:** [COMMERCE_INTEGRATION.md](COMMERCE_INTEGRATION.md) already specifies
most of this — the verified identity handoff, the canonical customer context, the
Shopify and WooCommerce connectors, and the rules the engine must obey once a
conversation carries another company's customer data. Start from that document rather
than from scratch; the CSV route is the cheaper first slice of the same design.

**Largest security surface of the eight.** Everything else moves the company's own data
around; this one puts a third party's customers into a conversation, so identity
verification is the feature, not a detail of it.

### 15.8 AI Voice Calling — Phase 6, size L

A real-time voice calling channel beside the chat widget. One call flow greets the
visitor with the company name, moves between the Support and Sales knowledge bases as
the conversation shifts, counts minutes against the company's plan or wallet, and saves
an AI call summary — along with the lead or ticket and the CRM push — for the team.
Phase 1 decides who may read call transcripts, change voice settings or watch minute
usage.

**Touches today:** more of this already exists than the name suggests.
`services/voiceChat.js` runs the whole loop — speech in, the grounded engine, speech
out — and deliberately decides nothing about the answer, so a call reuses the same
single pipeline as typed chat, locked rules included. `services/voiceUsage.js` already
meters minutes per UTC month and already excludes sandbox turns. Call summaries reuse
the existing summarisers; leads, tickets and CRM push come through `recordStream.js`
unchanged.

**What is genuinely new, hardest first:**

| Piece | Why it is new |
|---|---|
| Telephony | Today's voice is a turn over HTTP — record, send, answer, speak. A call is a continuous duplex stream with barge-in and a latency budget: a different transport (WebRTC or SIP), not a larger request. |
| Mid-call bot switching | `ChatSession.botType` is *the bot of the first turn*, held by a database CHECK constraint, and `recordStream.js` routes by it — sales to Leads, support to Tickets. A call that moves from support to sales breaks that assumption at both ends. |
| Minutes against money | Today's cap is a monthly allowance that fails **open** by design, with duration estimated from encoded audio size. Charging a wallet has to fail closed, measure rather than estimate, and bill a call while it is still running. |

**Depends on:** Phase 1 for the access rules, and Phase 2 if minutes are to draw on a
wallet. Without Phase 2 it still ships against today's monthly-minutes cap, so billing
is a sequencing preference, not a hard block.

**Worth settling before it starts:** whether a call is a first-class conversation in
the dashboard or a record of its own. §13 has no page for it either way, so this is new
navigation in the Orb Console as well as new backend.

## 16. Known limitations

- **Grounding is lexical, even with hybrid search.** The confidence gate is driven by
  the keyword score, so a question phrased with *entirely* different vocabulary from the
  documents routes to a handoff rather than answering from a meaning-only match.
  Deliberate: it keeps the anti-hallucination guarantee.
- **Hard knowledge split.** By design the Sales Bot cannot see support-only material and
  vice versa; shared policies must be scoped to both.
- **Readiness scores are guidance.** They reflect document coverage, not answer
  accuracy. Validate with real questions in Test bots.
- **Visitor emails are unverified.** Confirmations go to whatever address a visitor
  types, mitigated by the 24-hour per-address cooldown and by never echoing their text.
- **Country blocking is a deterrent.** A VPN defeats it.
- **No billing.** Covered by §15.2.
- **No longer a limitation: scaling out.** Shared state sits behind
  `lib/sharedStore.js`, which has a complete Redis driver (`SHARED_STORE=redis`);
  memory remains the default.
