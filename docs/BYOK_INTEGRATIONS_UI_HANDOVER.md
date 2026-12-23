# Integrations (bring your own key): UI handover

This is for the person building the dashboard screens for HubSpot, Zoho CRM, Zoho Desk, Freshdesk, Google Sheets and the Email connection. The backend is finished on `new_updates`. This document is the contract the screens build on.

**Status (2026-12-22):** a working version of every screen below is already in `apps/web` (section 13). Restyle it as you like; the contract here doesn't change.

## 1. What changed and why

Before, each company clicked "Connect" and was sent to a **KGT-owned** Zoho, HubSpot or Google app to sign in. That is gone. Now:

- Each company creates its **own** credential inside its **own** provider account (a HubSpot Private App token, a Zoho Self Client, a Freshdesk API key, or an Apps Script in its own Google Sheet) and pastes it into KGT Orb.
- KGT checks the credential with the provider straight away, stores it encrypted for that company only, and **never shows it again**. A status shows only "connected", the account name and the last 4 characters.
- KGT holds no provider app and no provider secret.
- **Only the company can see or change its integrations.** KGT staff get `403 company_only` on every integration route (section 9).

### Removed from the old UI (done)

These no longer exist on the backend, and the current screens no longer use them:

| File (apps/web) | What to remove |
|---|---|
| `CrmIntegrations.js` | The Zoho "Connect" button that redirects to an `authUrl` |
| `HubspotIntegration.js` | The HubSpot "Connect" button that redirects to an `authUrl` |
| `GoogleSheetsSync.js` | Google sign-in, the `spreadsheetId` field, and the Google email display |
| `lib/api.js` | The paths stay the same, but the bodies and replies change. `connectCrm(region)`, `connectHubspot()` and `connectSheets()` send the old bodies and expect `{ authUrl }`. Change them to send the bodies in sections 4–7; the reply is now the status. Add `getSheetsScript`, `testSheets`, `connectHelpdesk`, `setHelpdeskEnabled` and `getIntegrationActivity` if they are missing. |
| Staff console (`staffWorkspace` pages) | Integration pages: hide them; they now always return 403 |

## 2. Basics

- **Base path:** `/api/v1/client/workspace`. Send the same company sign-in token the dashboard already uses (`Authorization: Bearer …`).
- **Errors:** every failure returns `{ error, code?, field? }`.
  - `error` is plain words written for the company. **Show it exactly as it is**; it already says what to do next.
  - Use `code` only for logic, such as which button to offer (section 8).
  - `field` (on `missing` and `invalid_format`) names the request-body field that is wrong, e.g. `clientId`, `code`, `token`, `apiKey`, `freshdeskDomain`, `webAppUrl`, `orgId`, `departmentId`, `directoryId`. Highlight that field.
- **Rate limit:** connect and test calls are limited to 10 per 15 minutes per company. Over the limit you get `429` with `code: 'rate_limited'`.
- **One CRM per workspace:** Zoho CRM *or* HubSpot, not both. Connecting the second one returns `409` with `code: 'crm_slot_taken'` ("Disconnect HubSpot first…"). The status tells you this before the user tries (`blockedBy`, section 3).
- **One helpdesk per workspace:** connecting Freshdesk while Zoho Desk is connected (or the other way round) **replaces** the existing one. Warn the user before they confirm.
- **Pasted fields:** always use `type="password"` or a masked input for secrets. Never put a secret in the URL, local storage or logs. Clear the field after a successful connect.

## 3. Shared status fields (on every integration)

`GET /crm`, `GET /crm/hubspot`, `GET /helpdesk` and `GET /sheets-sync` all include these fields:

| Field | Type | Meaning / how to show it |
|---|---|---|
| `status` | `'connected' \| 'needs_attention' \| 'not_connected'` | Drives the badge colour (green / amber / grey) |
| `statusLabel` | `'Connected' \| 'Needs attention' \| 'Not connected'` | The badge text; use it as it is |
| `connected` | boolean | `true` for connected **and** for needs_attention (a key is stored) |
| `accountLabel` | string \| null | The company's account name at the provider, e.g. portal or org name |
| `credentialHint` | string \| null | The last 4 characters of the key, shown as `•••• abcd` |
| `lastWorkedAt` | ISO string \| null | "Last worked: 5 min ago" |
| `lastVerifiedAt` | ISO string \| null | Same value as `lastWorkedAt` (kept for older code) |
| `lastError` | `{ message, at }` \| null | Shown only while failing. Put `message` in an amber box under the badge |
| `needsReconnect` | boolean | `true` = an old KGT-app connection. Show "Disconnect, then connect again with your own key" |
| `authMode` / `mode` | string \| null | Informational only; don't build UI on it |
| `configured` | boolean | Always `true` now (nothing is needed on the server); safe to ignore |
| `connectedAt` | ISO string \| null | "Connected on …" |
| `recentLogs` | array | CRM and helpdesk only: the last few sends (section 7) |

**Needs attention** means a key is saved but its last use failed, for example because the key was revoked or a permission was removed. Show `lastError.message` and two buttons: **Reconnect** (open the connect form) and **Disconnect**.

## 4. HubSpot CRM

### Status: `GET /crm/hubspot`

```json
{
  "provider": "HUBSPOT", "status": "not_connected", "statusLabel": "Not connected",
  "connected": false, "accountLabel": null, "credentialHint": null,
  "lastWorkedAt": null, "lastError": null, "needsReconnect": false,
  "isEnabled": false, "portalId": null, "connectedAt": null,
  "requiredScopes": ["crm.objects.contacts.read", "crm.objects.contacts.write"],
  "blockedBy": null, "recentLogs": [], "webhookPath": null
}
```

- `blockedBy: "ZOHO"` means Zoho CRM holds the CRM slot. Disable Connect and show "Disconnect Zoho CRM first to use HubSpot."
- `requiredScopes`: show these in the setup steps. The token needs both.
- `webhookPath`: the address HubSpot posts status changes to. It names the company and carries **that company's own token** (`?tenant=<slug>&token=…`), so show it masked with a reveal button. It is relative, so put the API's public address in front of it (see the webhook steps below). It is `null` when the server has inbound webhooks turned off; hide the webhook section then.

### Connect: `POST /crm/hubspot/connect`

```json
{ "token": "pat-na1-…" }
```

The reply is the status above, now connected, plus `webhookPath`.

### Disconnect: `POST /crm/hubspot/disconnect`

The reply is `{ connected: false, status: 'not_connected', note }`. Show `note` as it is (it tells the user how to switch the token off in HubSpot too). When nothing was connected, `note` is `null`.

### Setup steps to show the company

1. In HubSpot open **Settings → Integrations → Private Apps** (newer accounts: **Development → Legacy apps**) and click **Create a private app**. Docs: https://developers.hubspot.com/docs/api/private-apps
2. Name it, for example "KGT Orb".
3. On the **Scopes** tab, tick `crm.objects.contacts.read` and `crm.objects.contacts.write`.
4. Click **Create app**, then on the **Auth** tab copy the **Access token** (it starts with `pat-`).
5. Paste it here and click **Connect**.
6. *(Optional, so status changes in HubSpot come back to KGT Orb)*:
   - In the same Private App open the **Webhooks** tab and set **Target URL** to `<API public address>` + `webhookPath`. Show this as a copy button.
   - Create subscriptions for **Contact → property change** on `hs_lead_status` and on `lifecyclestage`.

## 5. Zoho CRM

### Status: `GET /crm`

```json
{
  "provider": "ZOHO", "status": "not_connected", "statusLabel": "Not connected",
  "connected": false, "accountLabel": null, "credentialHint": null,
  "lastWorkedAt": null, "lastError": null, "needsReconnect": false,
  "isEnabled": false, "region": "in", "regionLabel": "India (zoho.in)",
  "regions": ["com","in","eu","au","jp","ca","sa"],
  "regionOptions": [{ "value": "com", "label": "United States (zoho.com)", "apiConsoleUrl": "https://api-console.zoho.com" }, "…"],
  "scopes": ["ZohoCRM.modules.leads.ALL","ZohoCRM.modules.contacts.ALL","ZohoCRM.modules.notes.ALL","ZohoCRM.org.READ"],
  "scopeString": "ZohoCRM.modules.leads.ALL,ZohoCRM.modules.contacts.ALL,ZohoCRM.modules.notes.ALL,ZohoCRM.org.READ",
  "requiredScopes": ["ZohoCRM.modules.leads.ALL","ZohoCRM.modules.contacts.ALL","ZohoCRM.modules.notes.ALL"],
  "codeDuration": "10 minutes", "blockedBy": null, "connectedAt": null,
  "recentLogs": [], "statusWebhookPath": null
}
```

- **Data centre dropdown:** build it from `regionOptions` (`value` / `label`). When the user picks one, update the "Open Zoho API Console" link to that option's `apiConsoleUrl`.
- **`scopeString`:** show it in a read-only box with a copy button. The user pastes exactly this into Zoho.
- **`blockedBy: "HUBSPOT"`:** disable Connect and show "Disconnect HubSpot first to use Zoho CRM."
- **`statusWebhookPath`:** handled like HubSpot's `webhookPath` (`null` = hide that section). It also carries the company's own token, so mask it. KGT's platform secret is **never** accepted on the webhook: only the company's own address works, and only while it is connected to Zoho with its own Self Client.
- **`syncEnabled`:** `true` unless the server sets `CRM_SYNC_ENABLED=false` (a kill switch; on by default). When `false`, show "Sending leads is switched off on this server right now".

### Connect: `POST /crm/connect`

```json
{ "clientId": "1000.…", "clientSecret": "…", "code": "1000.…", "region": "in" }
```

- The reply is the connected status plus `statusWebhookPath`.
- The code expires after `codeDuration`. If the user waits too long, the error code is `code_expired`; tell them to generate a new code.

### Disconnect: `POST /crm/disconnect`

Returns `{ connected: false, status, note }`. Show `note` as it is.

### Setup steps to show the company

1. Pick your Zoho data centre: the one in your Zoho address, for example `zoho.in` means India.
2. Open the **Zoho API Console** (`apiConsoleUrl`), click **Add Client** (or **Get Started**), then choose **Self Client** → **Create** → **OK**.
3. On the **Client Secret** tab, copy the **Client ID** and **Client Secret** and paste them here.
4. On the **Generate Code** tab:
   - **Scope:** paste `scopeString`.
   - **Time duration:** 10 minutes.
   - **Description:** "KGT Orb".
   - Click **Create**, choose your CRM portal, and copy the code.
5. Paste the code here and click **Connect** within 10 minutes.
6. *(Optional, so lead status changes in Zoho come back to KGT Orb)*:
   - In Zoho CRM open **Setup → Automation → Actions → Webhooks → Configure Webhook**.
   - **Method:** POST.
   - **URL:** `<API public address>` + `statusWebhookPath`.
   - **Module:** Leads.
   - **Body parameters:** `recordId` = Lead Id, `status` = Lead Status, `email` = Email.
   - Then add a **Workflow Rule** on Leads ("when Lead Status is updated") that calls this webhook.

## 6. Helpdesk: Freshdesk or Zoho Desk

### Status: `GET /helpdesk`

```json
{
  "providers": ["zoho_desk","freshdesk"], "provider": null,
  "status": "not_connected", "statusLabel": "Not connected", "connected": false,
  "accountLabel": null, "credentialHint": null, "lastWorkedAt": null, "lastError": null,
  "needsReconnect": false, "isEnabled": false,
  "freshdeskDomain": null, "region": null, "regionLabel": null,
  "regions": ["com","in","eu","au","jp","ca","sa"], "regionOptions": ["… same as Zoho CRM …"],
  "orgId": null, "departmentId": null, "connectedAt": null,
  "deskScopes": ["Desk.tickets.CREATE","Desk.tickets.READ","Desk.contacts.CREATE","Desk.basic.READ"],
  "deskScopeString": "Desk.tickets.CREATE,Desk.tickets.READ,Desk.contacts.CREATE,Desk.basic.READ",
  "deskRequiredScopes": ["Desk.tickets.CREATE","Desk.basic.READ"],
  "codeDuration": "10 minutes", "recentLogs": []
}
```

`provider` is `'freshdesk'`, `'zoho_desk'` or `null`. Show a provider picker (two cards) when it is `null`.

### Connect: `POST /helpdesk/connect`

The body depends on the provider.

**Freshdesk:**

```json
{ "provider": "freshdesk", "freshdeskDomain": "yourcompany.freshdesk.com", "apiKey": "…" }
```

**Zoho Desk:**

```json
{ "provider": "zoho_desk", "clientId": "1000.…", "clientSecret": "…", "code": "1000.…", "region": "in",
  "orgId": "(optional)", "departmentId": "(optional)" }
```

- Put `orgId` and `departmentId` under "Advanced". Leave them empty unless the error asks for them: `choose_org` means the Zoho user belongs to several Desk organizations.
- The reply is the status.

### Turn sending on or off: `PATCH /helpdesk`

The body is `{ "isEnabled": true | false }`. This pauses ticket sending without removing the key, so use a toggle switch.

### Disconnect: `POST /helpdesk/disconnect`

Returns `{ connected:false, status, note, provider }`. Show `note`.

### Setup steps: Freshdesk

1. Enter the address you sign in to Freshdesk with, for example `yourcompany.freshdesk.com`.
2. In Freshdesk click **your profile picture → Profile settings → View API key**, then copy it. Use an agent with ticket access; an admin is simplest.
3. Paste the key and click **Connect**.

### Setup steps: Zoho Desk

These are the same as Zoho CRM steps 1–5, with two differences:

- The scope is `deskScopeString`.
- When you click **Create** for the code, choose your **Desk** portal.

You can reuse the same Self Client as Zoho CRM, but each needs its own code.

## 7. Google Sheets (Apps Script in the company's own sheet)

KGT never signs in to Google. KGT generates a small script, the company deploys it in its own sheet as a web app, and pastes back the web app address.

### Status: `GET /sheets-sync`

```json
{
  "status": "not_connected", "statusLabel": "Not connected", "connected": false,
  "accountLabel": null, "credentialHint": null, "lastWorkedAt": null, "lastError": null,
  "needsReconnect": false, "mode": null, "connectedAt": null, "connectedBy": null,
  "spreadsheetName": null, "tabName": "KGT Orb", "defaultTab": "KGT Orb",
  "columns": ["Timestamp","Event","Email","Name / Kind","Summary / Query","Session","Bot"],
  "events": ["lead.created"], "enabled": false, "lastStatus": null, "lastSyncAt": null,
  "availableEvents": ["lead.created","ticket.created","ticket.contact_added","chat.session.completed"]
}
```

**What changed:** `email` and `spreadsheetId` are no longer returned. Show `spreadsheetName` (or `accountLabel`) instead.

### The flow (4 calls)

1. **`POST /sheets-sync/script`** (no body) returns `{ script, setupToken, expiresAt, scriptVersion, steps }`.
   - Show `script` in a read-only code box with a **Copy** button.
   - Keep `setupToken` **in memory only** (component state). Don't show it.
   - Show `steps` as a numbered list; they are ready to display.
   - Nothing is saved yet. Calling this again gives a new script and token, so the old one stops working.
   - The setup expires at `expiresAt` (24 h).
2. The user deploys the script in Google (the `steps` explain how) and pastes the **Web app URL**.
3. **`POST /sheets-sync/connect`** with `{ "webAppUrl": "https://script.google.com/macros/s/…/exec", "setupToken": "<from step 1>", "sheetName": "(optional)" }`.
   - KGT calls the web app, checks it is the KGT script with the matching secret, and saves it.
   - The reply is the status.
4. **`POST /sheets-sync/test`** adds one test row and returns `{ appended: true, status }`. Show a "Send test row" button once connected.

### Settings: `PUT /sheets-sync/settings`

```json
{ "tabName": "KGT Orb", "events": ["lead.created","ticket.created"], "enabled": true }
```

- All fields are optional; send only what changed.
- `events` must come from `availableEvents`; show them as checkboxes.
- The reply is the status.

### Disconnect: `POST /sheets-sync/disconnect`

The reply is the status plus `note`, which tells the user how to archive the script in Google. Show it.

### Sheets error codes worth special UI

| `code` | Show |
|---|---|
| `not_public` | Highlight the "Who has access: **Anyone**" step |
| `not_found` | "Check you copied the Web app URL (ends in /exec), not the editor URL" |
| `not_kgt_script` | "Code.gs must contain only the KGT script; paste it again" |
| `secret_mismatch` / `setup_expired` | Offer **Generate a new script** (call step 1 again) |
| `invalid_format` | Highlight the URL field |

## 8. Error codes (all integrations)

The `error` text is always safe to show. Use `code` to pick which field to highlight or which button to offer.

| `code` | HTTP | Meaning | Suggested UI |
|---|---|---|---|
| `missing` | 400 | A required field is empty | Highlight the empty field |
| `invalid_format` | 400 | The pasted value doesn't look right (wrong prefix, spaces, too long) | Highlight the field |
| `invalid_region` | 400 | No or unknown Zoho data centre | Highlight the dropdown |
| `rejected` | 400 | The provider said the key is wrong | Highlight the key field |
| `invalid_client` | 400 | The Zoho Client ID/Secret don't match this data centre | Highlight ID, secret and region |
| `code_expired` | 400 | The Zoho code expired or was already used | "Generate a new code" |
| `no_refresh_token` | 400 | Zoho gave no lasting access | "Generate a new code" |
| `missing_scope` | 400 | A permission is missing | Point at the scope box / scope list |
| `revoked` | 400 | The saved connection was revoked at the provider | Offer **Reconnect** |
| `unreadable` | 400 | The saved key can't be read | Offer **Disconnect** then connect |
| `not_found` | 400 | No Freshdesk account at that address (or Sheets: see above) | Highlight the domain/URL |
| `choose_org` / `org_not_found` | 400 | Zoho Desk organization ID needed or wrong | Open "Advanced", highlight `orgId` |
| `department_not_found` / `no_department` | 400 | Zoho Desk department problem | Open "Advanced", highlight `departmentId` |
| `no_desk_org` | 400 | This Zoho user has no Desk organization in that data centre | Highlight the region |
| `provider_refused` | 400 | The provider refused for another reason | Show the message |
| `host_not_allowed` | 400/502 | The address isn't an allowed provider address | Highlight the URL/domain |
| `provider_error` | 502 | The provider had a problem | "Try again" button |
| `rate_limited` | 429/502 | Too many tries (ours or the provider's) | Disable the button for a minute |
| `encryption_unavailable` | 503 | The server can't store keys right now | "Contact support" |
| `timeout` | 502 | The provider didn't answer in time | "Try again" button |
| `unreachable` | 502 | The provider couldn't be reached | "Try again" button |
| `crm_slot_taken` | 409 | The other CRM holds the slot | Show the message |
| `invalid_provider` | 400 | Unknown helpdesk / email provider | (a bug in the screen) |
| `not_connected` | 404 | Helpdesk or Sheets change with nothing connected | Reload the status |
| `invalid_events` | 400 | Sheets events not from `availableEvents` | Reset the checkboxes |
| `needs_reconnect` | 400 | Sheets: an old KGT-app connection | Offer **Disconnect** then connect |
| `nothing_to_update` | 400 | A settings / toggles call with no recognised field | (a bug in the screen) |
| `invalid_integration` | 400 | Activity: unknown `integration` filter | Reset the filter |
| `invalid_cursor` / `invalid_before` | 400 | Activity: bad paging value | Start from the first page |
| `setup_expired` | 400 | Email: the consent took over 30 min, or another connect was started | "Start again" |
| `redirect_mismatch` | 400 | Email: the redirect URI on the company's app doesn't match | Point at the redirect URI box |
| `company_only` | 403 | KGT staff on an integration route | Don't show integration pages to staff |

## 9. Staff (KGT operators) are locked out

Every route under `/crm`, `/helpdesk`, `/sheets-sync`, `/integrations` and `/email-connection` on the **staff** mount (`/api/v1/tenants/:tenantId/...`) returns:

```json
{ "error": "Integrations are managed by the company itself. KGT staff can't view or change them.", "code": "company_only" }
```

This is on purpose. In the staff console, remove the integration pages or replace them with a one-line notice. Other staff pages are unaffected.

## 10. Activity log: `GET /integrations/activity`

Shows the company who connected, changed or disconnected what, and every send to its CRM, helpdesk and sheet. It never includes a key.

### Query parameters

| Parameter | Values |
|---|---|
| `integration` | Optional: `zoho_crm`, `hubspot`, `zoho_desk`, `freshdesk` or `google_sheets`. Anything else returns 400. |
| `limit` | 1–200, default 50 |
| `cursor` | For the next page: pass the previous reply's `nextCursor`. A bad one is `400 invalid_cursor`. |
| `before` | Older ISO-time paging, still accepted (`nextBefore`). Prefer `cursor`: with many items in the same second, `before` can skip some. A bad time is `400 invalid_before`. |

### Reply

```json
{
  "items": [
    {
      "id": "e_…", "at": "2026-12-22T10:15:00.000Z",
      "integration": "hubspot", "integrationLabel": "HubSpot",
      "kind": "connection", "action": "connected", "actionLabel": "Connected",
      "status": "success", "message": "Connected KGT Solutions.",
      "by": "owner@company.com", "reference": null
    }
  ],
  "integrations": { "zoho_crm": "Zoho CRM", "hubspot": "HubSpot", "zoho_desk": "Zoho Desk", "freshdesk": "Freshdesk", "google_sheets": "Google Sheets" },
  "nextCursor": "eyJhdCI6…", "nextBefore": "2026-12-21T08:00:00.000Z"
}
```

### Item fields

| Field | Values / meaning |
|---|---|
| `kind` | `connection` (connect / disconnect / settings changes) or `delivery` (a lead, contact, ticket or row sent) |
| `status` | `success`, `failed`, `pending` or `skipped`. Use green, red, grey and grey. |
| `by` | The email of the company user who did it, or `"KGT Orb"` for automatic sends |
| `reference` | For deliveries, the lead or ticket it came from (link to it when present) |
| `nextCursor` | `null` = no more pages. Show a **Load more** button while it is set; every item comes exactly once, in order (newest first, ties by id). |

Use `integrations` to build the filter dropdown. A good layout is a table (time · integration · what happened · by · result) on an "Activity" tab, plus the same list filtered to one integration on that integration's own page.

### `recentLogs` on the CRM and helpdesk statuses

This is a shorter list of the last few sends:

- **CRM:** `{ id, operation, direction, status, crmRecordId, error, createdAt }`
- **Helpdesk:** `{ id, provider, operation, status, externalTicketId, error, createdAt }`

The activity endpoint is the fuller version, so it is fine to use only that.

### Skipped sends

A send recorded with status `skipped` and reason `needs_reconnect` means the company still has an old KGT-app connection. The status for that integration shows `needsReconnect: true`. Prompt them to reconnect.

## 11. What the company sees in its CRM (no UI work, for reference)

- **Zoho CRM:** a new Lead. When the visitor used the contact form, the visitor's message goes into the lead's **Description** field.
- **HubSpot:** a Contact with a note. The note includes the chat summary and the visitor's message.
- **Contact form with no chat first:** these leads now get a summary written from the visitor's message, instead of failing with "conversation has no messages".

## 12. Email connection (Email settings page)

KGT has no Google or Microsoft app. The company registers its **own** OAuth app and pastes its client; the mailbox owner then signs in on that app's consent screen.

### Status: `GET /email-connection`

The shared fields (section 3), plus:

```json
{
  "configured": true, "provider": "google", "email": "owner@company.com", "directoryId": null,
  "connectedAt": "…", "connectedBy": "owner@company.com",
  "providers": { "google": { "configured": true, "scope": "…gmail.send…", "steps": ["…"] }, "microsoft": { "…": "…" } },
  "redirectUris": { "google": "https://<api>/api/v1/public/email/google/callback", "microsoft": "…/microsoft/callback" },
  "toggles": { "leadAlerts": true, "attentionAlerts": true, "visitorConfirmation": true }
}
```

- Show `providers[provider].steps` as a numbered list and `redirectUris[provider]` with a copy button: the company adds exactly that URI to its app.
- `credentialHint` is the last 4 of the client id's own part.
- `needsReconnect: true` = an old KGT-app connection; it no longer sends. Ask the company to disconnect and connect with its own app.

### Connect: `POST /email-connection/connect`

```json
{ "provider": "google", "clientId": "….apps.googleusercontent.com", "clientSecret": "GOCSPX-…" }
{ "provider": "microsoft", "clientId": "<GUID>", "clientSecret": "<secret Value>", "directoryId": "(optional)" }
```

- The reply is `{ authUrl, redirectUri }`. Send the browser to `authUrl`. Nothing active changes until the consent comes back.
- The callback returns to `/dashboard/smtp?email=connected` or `?email=error&reason=<word>`. Reasons: `expired`, `invalid_client`, `redirect_mismatch`, `code_expired`, `no_refresh_token`, `access_denied`, `revoked`, `exchange_failed`. Turn them into plain words; the provider's own text is never passed back.
- Limited to 10 per 15 minutes per company.

### Disconnect: `POST /email-connection/disconnect`

Returns the status plus `note` (for Google it says access was also switched off at Google). Show it.

## 13. What is already built in `apps/web`

- `components/workspace/integrationKit.js`: status badge, connection summary (account, `•••• hint`, last worked, last error, old-app notice), masked inputs, setup steps, copy boxes (masked for webhook URLs), data-centre dropdown, `code`/`field` → highlighted field, and the activity list with filter and **Load more** (cursor).
- `CrmIntegrations.js` (Zoho Self Client), `HubspotIntegration.js` (Private App token), `HelpdeskIntegration.js` (Freshdesk / Zoho Desk, with Advanced org/department, a pause toggle and a confirm-before-replace warning), `GoogleSheetsSync.js` (script → URL → connect → test row → settings), `EmailConnections.js` (own OAuth client + redirect URI + toggles).
- `pages/dashboard/integrations.js`: all cards plus an "Integration activity" card for every integration.
- The staff console has no integration pages.

## 14. Checklist for the screens

- [x] Each integration card shows `statusLabel` badge, `accountLabel`, `•••• credentialHint`, "Last worked …" and `lastError.message` when set
- [x] Connect forms post the bodies in sections 4–7, with masked secret inputs, and clear them after success
- [x] Setup steps per provider, with copy buttons for `scopeString` / `deskScopeString`, `script`, and the webhook URLs
- [x] Zoho data centre dropdown from `regionOptions`, which also sets the API Console link
- [x] `blockedBy` disables the other CRM's Connect button
- [x] A warning before replacing one helpdesk with the other
- [x] Disconnect shows the returned `note`
- [x] Error `error` text shown as it is, and `code` used to highlight fields
- [x] A helpdesk on/off toggle (`PATCH /helpdesk`)
- [x] Sheets: generate script, then paste URL, then connect, then a test row button, with settings checkboxes from `availableEvents`
- [x] An activity tab with filter and **Load more**
- [x] All old KGT sign-in redirects, `spreadsheetId` and the Google email removed
- [x] Integration pages hidden in the staff console
- [x] Email: own OAuth client form, redirect URI copy box, callback reasons in plain words
