# CRM Integration — Notes & Discussion

Working notes on how the CRM integration (Zoho CRM / HubSpot) behaves in this
platform: request flows, the single-CRM "slot" design, OAuth scopes, the
security/trust model, and a plan for supporting both CRMs at once.

Grounded in the code under `apps/api/src/services/crm/` (`zohoAuth.js`,
`zohoSync.js`, `hubspotAuth.js`, `hubspotSync.js`, `crmSettings.js`,
`hubspotSettings.js`, `crmSync.js`) and the routes `crmOAuth.routes.js` /
`crmWebhook.routes.js`. The Orb UI lives at `apps/web/components/orb/integrations/`.

_Last updated 2026-12-22._

---

## 1. What the CRM integration does (high level)

A chatbot captures leads; the CRM integration mirrors those leads into the
tenant's CRM and keeps lead status in step — in **both directions**:

- **Outbound:** app → CRM. A captured lead is upserted into the CRM; the chat
  summary is attached as a note.
- **Inbound:** CRM → app. When a sales rep changes a lead's status in the CRM, a
  webhook pushes that change back so the app's Leads page reflects reality.

Two separate, competing CRM products are supported — **Zoho CRM** and **HubSpot**
— as two distinct integrations (separate OAuth apps, scopes, sync engines and
webhook handlers). They are **not** the same thing; see §4.

---

## 2. Request / process flows (current, single-slot)

### 2.1 Connect (one-time OAuth)

```
Orb UI (CrmPanel)  --connectCrm(region)-->  API beginConnect (crmSettings.js)
   - upsert tenantCRMIntegration  (THE SLOT: unique per tenantId, provider='ZOHO', region)
   - sign state token { tenantId, region }
   <-- returns authUrl
Browser full-page redirect --> Zoho consent screen (user logs in + approves scopes)
   --> redirect /integrations?code=...&state=...
API crmOAuth.routes -> completeConnect
   - verify signed state (prevents CSRF / tenant swap)
   - exchange code -> access + refresh tokens
   - encrypt() refresh token -> DB (NEVER returned to the browser)
   --> redirect /integrations?crm=connected
Orb UI toasts "Connected", invalidates QK.crm
```

### 2.2 Outbound (visitor leaves a lead → CRM)

```
Bot/chat captures email/intent --> Lead created (saved LOCALLY first)
   --> async job: crmSync orchestrator loads the ONE slot row
   --> gates: configured? syncEnabled? provider==='ZOHO'?   (any no -> skip, logged)
   --> zohoSync.js: refresh access token -> "lead.upsert" (create or dedupe) -> "note.attach"
   --> on success: Lead.crmProvider='ZOHO', crmRecordId=..., crmSyncedAt
   --> write CrmSyncLog (SUCCESS | FAILED | RETRYING)
```

Key property: the chat never blocks on the CRM, and a CRM outage never loses a
lead (it's already saved locally; sync retries).

### 2.3 Inbound (rep changes status in CRM → app)

```
Rep sets New->Contacted in Zoho --> Zoho fires webhook (recordId, status, tenant slug)
   --> API crmWebhook.routes: resolve tenantId (by slug / portalId)
   --> applyInboundStatus: find Lead WHERE crmProvider='ZOHO' AND crmRecordId=recordId (in tenant)
   --> update Lead.status + CrmSyncLog (inbound)
   --> Orb Leads page reflects the new status
```

### 2.4 The whole loop in one line

```
Connect (fills the 1 slot, tokens encrypted)
  -> lead captured -> saved locally -> crmSync checks the slot's gates
  -> zohoSync upsert + note -> recordId stored on the lead -> logged
  -> rep edits in CRM -> webhook -> match by (provider, recordId) -> lead status updated
```

---

## 3. The single "CRM slot"

- There is **one `tenantCRMIntegration` row per tenant** — the table is unique on
  `tenantId` (`findUnique({ where: { tenantId } })`).
- That one row has a **`provider`** field: `'ZOHO'` **or** `'HUBSPOT'`.
- Each `Lead` stores a single `crmProvider` + `crmRecordId` (one mirrored record
  per lead). The schema itself assumes one CRM.

**Why one slot?** So a captured lead has exactly **one home**: it syncs to one
CRM, and status flows back from one CRM, with no "which copy is right?" conflict.

**Three gates** run before any outbound call: `configured` (is the OAuth app set
up on the server), `syncEnabled` (outbound on platform-wide), and the `provider`
match.

---

## 4. Zoho vs HubSpot — different products, one slot

- **Not the same.** Rival CRMs, different companies, fully separate code paths
  (`zohoAuth`/`zohoSync` vs `hubspotAuth`/`hubspotSync`), different scopes and
  webhook handlers.
- **Mutually exclusive.** They compete for the single CRM slot. Connecting one
  fills the slot; the other is **blocked** until you disconnect.
  - `hubspotSettings.js` sets `blockedBy: integration.provider` when the slot is
    taken by the other provider → UI shows "Zoho in use" and disables Connect.
  - A connect attempt is refused with `409`: *"Disconnect ZOHO first — a
    workspace can connect one CRM at a time."* (guarded again at OAuth completion).
- It is **symmetric**: whichever you connect first wins the slot. Analogy: a
  phone's default-maps app — different apps, one "default" slot.

---

## 5. OAuth scopes — what the platform can do

The power granted is exactly the OAuth scopes requested.

### Zoho (`zohoAuth.js` `DEFAULT_SCOPE`)
```
ZohoCRM.modules.leads.ALL , ZohoCRM.modules.notes.ALL , ZohoCRM.settings.ALL
```
| Scope | Grants |
|---|---|
| `modules.leads.ALL` | **Full CRUD on Leads** — read every lead, create, update, **delete** |
| `modules.notes.ALL` | Full CRUD on Notes |
| `settings.ALL` | Read CRM settings/metadata (modules, fields, layouts) — used for field mapping |

- **CAN:** read/create/update/delete **Leads** and **Notes**, read settings
  metadata, with **standing offline access** (a server-side refresh token) until
  revoked.
- **CANNOT:** touch Contacts, Deals, Accounts, Tasks, reports, users — those
  modules were never requested. The wider CRM is out of reach.
- Overridable via `ZOHO_SCOPE` env.

### HubSpot
- Separate OAuth app (`HUBSPOT_CLIENT_ID/SECRET`), `DEFAULT_SCOPE` overridable
  via `HUBSPOT_SCOPE`; mirrors leads into HubSpot as Contacts.

**"Can vs does":** the sync *code* only upserts leads + attaches notes + reads
status. But the token's power is the **scopes**, not what the code currently
does — a bug/compromise could use the full scope (incl. delete).

---

## 6. Security & trust model

### 6.1 Cross-tenant isolation (tenant A vs tenant B)

By design, **no tenant can read another tenant's CRM.** Everything is keyed on
`tenantId`:
- One integration row per tenant (unique on `tenantId`); logs filtered
  `where: { tenantId }`.
- Tokens encrypted at rest (`encrypt(refreshToken)`), never sent to the browser.
- OAuth `state` is a **signed token carrying `tenantId`** — prevents CSRF /
  binding your Zoho to someone else's workspace.

The isolation only leaks if one of these breaks (ranked):

| # | Risk | Attack | Mitigation |
|---|---|---|---|
| 1 | **IDOR / broken tenant scoping** | An endpoint derives `tenantId`/`leadId` from client input instead of the session → read/edit another tenant's leads | Always derive `tenantId` from the auth session; filter every query by it; never trust it from the request |
| 2 | **Inbound webhook spoofing** | Webhook resolves tenant from an unauthenticated **slug/portalId** in the payload → forge "status changed" events | Verify provider signature/shared secret before trusting the payload; rate-limit; treat slug as untrusted |
| 3 | **Token-at-rest compromise** | DB leak + key leak → write access to all tenants' CRMs | Key in a KMS/secrets manager (not next to the DB); rotation; least-privilege DB; per-tenant keys |
| 4 | **Over-broad scopes** | Stolen token does more damage than needed | Minimum scopes; split read vs write |
| 5 | **Confused deputy / region SSRF** | Unvalidated `region` used to build the API host | Allowlist regions to known DC hosts (region is already an enum) |
| 6 | **Session hijack / XSS** | Drive actions as the user (tokens never reach the browser, but the session can) | CSP/XSS hygiene, httpOnly/SameSite cookies, short sessions |
| 7 | **Insider / platform god-access** | Backend can decrypt any tenant's token | Access controls + audit logging on the token store (sync log already audits per tenant) |

### 6.2 Trust from the customer's side ("can the platform change MY CRM?")

- **Yes — within the modules you granted** (Leads, Notes), the platform can
  add/edit/**delete** records, **whenever it wants, without asking again** each
  time. It **cannot** touch modules you didn't grant.
- This is **not a vulnerability** — it's how OAuth works. You *did* approve, once,
  at the consent screen; that grant is **standing** until revoked. Same for
  Zapier, Make, any connected app. There is no per-edit approval in OAuth.
- The legitimate concern is **trust**: once connected, a buggy/compromised/
  malicious platform could misuse the standing access.

**How the customer caps the platform's power:**
1. **Connect a restricted CRM user** (not an admin) — e.g. a Zoho profile limited
   to Leads with no Delete. Zoho enforces the user's role *on top of* the OAuth
   scope, so the token can't exceed what that user may do. **Strongest control.**
2. **Revoke anytime** in the CRM's connected-apps settings — access dies instantly.
3. **Audit** — the CRM's own audit log shows every action the integration took.

**Scope-tightening worth flagging to the vendor:** `notes.ALL` and `settings.ALL`
are broader than needed (settings could be read-only field metadata); Leads could
use `.CREATE/.READ/.UPDATE` instead of `.ALL` to drop delete.

---

## 7. Option: outbound-only (minimize exposure)

If the goal is to push leads **into** the CRM without granting edit/delete or
accepting write-back, restrict to outbound-only:

| | Two-way (now) | Outbound-only |
|---|---|---|
| Scope needed | `leads.ALL` (incl. delete) + inbound webhook | **`leads.CREATE`** (+ maybe `notes.CREATE`) |
| Can edit/delete your leads? | Yes | **No** — only add new ones |
| Inbound webhook spoofing risk | Exists | **Gone** (no inbound endpoint) |
| Reads all your existing leads? | Yes | **No** |

Outbound-only largely neutralises the "platform can manipulate my CRM" concern —
it can only drop new leads in. Change would live in `zohoAuth.js` (scope) +
`crmSync.js` (drop inbound handling).

---

## 8. Plan: support BOTH CRMs at once (remove the single slot)

Goal: a workspace can connect **Zoho and HubSpot simultaneously** — leads sync to
both, status comes back from both.

### Decisions to lock first
1. **Routing** — every lead to both CRMs, or route by bot/type? (assume both get all)
2. **Status conflict** — if both CRMs push status, who wins? last-write-wins, or a
   designated "primary status CRM"?
3. **Migration** — existing single-slot tenants must keep working.

### Phases
1. **Data model**
   - Integrations: change uniqueness `tenantId` → composite **`(tenantId, provider)`**.
   - Lead↔CRM: replace single `crmProvider`/`crmRecordId` with a join table
     **`LeadCrmLink(leadId, provider, crmRecordId, syncedAt, lastStatus)`**, unique
     on `(leadId, provider)`.
   - Add `provider` to the sync log if missing. Migration backfills existing data.
2. **Backend sync**
   - Remove the single-slot guard (`blockedBy`, 409 conflict, OAuth-completion guard).
   - Outbound = **fan-out** to all connected+enabled integration rows; write a
     `LeadCrmLink` per provider.
   - Inbound = resolve by `(provider, recordId)` against `LeadCrmLink`.
   - Implement the chosen status-conflict policy.
3. **Status/settings APIs** — drop `blockedBy`; disconnect one provider without
   touching the other.
4. **UI (Orb)** — remove "pick one"/`blockedBy` handling so both tiles can be live;
   optionally show per-lead "synced to Zoho + HubSpot".
5. **Safety/rollout** — per-tenant feature flag; dedup per provider; tests for
   fan-out, dual inbound, disconnect-one.

### Current vs needed

| Area | Status | For "both" |
|---|---|---|
| Per-provider OAuth (connect/refresh/encrypt) | ✅ Done (`zohoAuth`, `hubspotAuth`) | Reuse as-is |
| Per-provider sync engines | ✅ Done (`zohoSync`, `hubspotSync`) | Call both instead of one |
| Per-provider webhook endpoints | ✅ Done (`crmWebhook.routes`) | Re-point to `LeadCrmLink` |
| Separate status reads | ✅ Done (`getCrmStatus`/`getHubspotStatus`) | Drop `blockedBy` only |
| One-slot DB model (`tenantCRMIntegration` unique on `tenantId`) | ⚠️ Blocks this | → `(tenantId, provider)` |
| Lead→CRM 1:1 (`crmProvider`/`crmRecordId` on Lead) | ⚠️ Blocks this | New `LeadCrmLink` + migration |
| Slot guard (`blockedBy`, 409, pick-one UI) | ⚠️ Enforces single | Remove backend guard + UI wording |
| Outbound fan-out to multiple CRMs | ❌ Not built | New orchestration loop |
| Dual-inbound status conflict policy | ❌ Not built | Decide + implement |
| Multi-CRM UI state (both live) | ❌ Not built | Minor directory change |
| Migration + feature flag | ❌ Not built | New |

**Bottom line:** ~70% of the hard parts (OAuth, both sync engines, both webhooks,
separate status APIs) already exist per-provider. The real work is the **data
model** (integration uniqueness + a lead↔CRM join table + migration), the
**outbound fan-out**, and the **dual-inbound conflict rule**. The Orb UI change is
small. This is almost entirely an `apps/api` + Prisma effort.
