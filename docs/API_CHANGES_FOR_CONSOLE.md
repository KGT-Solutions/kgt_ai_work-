# API changes for the Orb Console

These are the backend changes made for the five items the Console needed from the API (Roadmap Brief, "Five items blocked on the API"). This guide is for whoever connects the Figma Console screens. Each section covers what changed, the exact request and response shapes, and how the screen should use them.

All changes are **additive**. Existing fields keep their names and meaning, and nothing was removed. The one exception is the raw `sourcePageCount` column, which is never sent; it is exposed as `pageCount`.

Base paths used below:

| Prefix | Who calls it | Auth |
|---|---|---|
| `/api/v1/client/workspace` | the Console (signed-in company user) | `Authorization: Bearer <client token>` |
| `/api/v1/public/auth` | sign-up and forgot-password screens | none |
| `/api/v1/public/register` | the sign-up wizard | none (sign-up token where it already applied) |
| `/api/v1/tenant-chat/:slug` | the public widget | API key / origin, unchanged |

---

## 1. Chat: `noMatch` and `matchReason`

**Routes:** `POST /api/v1/client/workspace/chat` (Console test chat) and `POST /api/v1/tenant-chat/:slug/chat` (public widget). Voice chat replies carry it too, because they use the same pipeline.

Every chat reply now includes:

| Field | Type | Sent to | Meaning |
|---|---|---|---|
| `noMatch` | boolean | everyone | `true` when the bot could **not** answer from the company's knowledge (fallback reply, hand-off to a person, off-topic redirect, refused photo). `false` for a real answer, and also for a paused-session reply. |
| `matchReason` | string or null | Console test chat only | Why the reply missed: `no_answer`, `off_topic`, `outage` or `budget`. `partial` means the bot answered but part of the question wasn't covered. `null` means a full answer. |

The confidence score itself is still never sent.

**Console use:** mark replies with `noMatch: true` (e.g. a "Not in your knowledge" badge), and in the test chat show `matchReason` as the explanation.

```json
{
  "answer": "I don't have that information yet…",
  "noMatch": true,
  "matchReason": "no_answer",
  "sources": [],
  "missingInfo": null,
  "followUps": [],
  "sessionId": "…",
  "botType": "support",
  "language": "en",
  "products": []
}
```

---

## 2. Documents: `type` and `pageCount`

Every document the Console receives now has two extra fields:

| Field | Type | Values |
|---|---|---|
| `type` | string | `website`, `pdf`, `word`, `text`, `file`, `written`, `catalog`, `other` |
| `pageCount` | number or null | Total pages of the uploaded **PDF** this document came from. `null` for everything else, and for PDFs uploaded before this was recorded. |

How `type` is decided:

- `website`: crawled from the company's site.
- `pdf` / `word` / `text`: an upload, picked by file extension (`.pdf`; `.docx`; `.txt` / `.md` / `.markdown`).
- `file`: an upload with an unrecognised extension.
- `written`: typed by a person (Write tab, a ticket answer, an Improvement fix).
- `catalog`: the product catalog document.
- `other`: an old document saved before sources were tracked.

A PDF is split into several documents (one per section). **Every section of the same PDF has the same `pageCount`.** To show "Return_Policy.pdf · 12 pages", group by `sourceFile`.

**Routes that return documents with these fields:**

- `GET /documents` (list)
- `POST /documents` (write a document)
- `PATCH /documents/:documentId` (edit)
- `POST /scrape` → `documents[]`
- `POST /tickets/:id/answer` → `document`

`POST /documents/file` and `POST /documents/pdf` are unchanged: they return counts, not documents. After an upload, call `GET /documents` again to see the new rows with their `pageCount`.

```json
{
  "id": "…",
  "title": "Returns — Section 2",
  "category": "CUSTOM_POLICY",
  "botScope": "AUTO",
  "origin": "file",
  "sourceFile": "Return_Policy_2026.pdf",
  "sourceUrl": null,
  "type": "pdf",
  "pageCount": 12,
  "addedVia": "upload",
  "createdAt": "…",
  "updatedAt": "…"
}
```

### Sign-up wizard: carry `pageCount` through

`POST /api/v1/public/register/analyze-file` and `POST /api/v1/public/register/analyze-pdf` now return `sourceFile` and `pageCount` on each page. **Send both back unchanged** with each page on `POST /api/v1/public/register/complete`, and the saved documents keep their page total.

The server keeps `pageCount` only when the page is from a `.pdf` file and the value is a whole number from 1 to 10000. Anything else is silently ignored (not an error).

Pages from `/analyze-pdf` are now saved as files (`type: "pdf"`). Before this they were saved as written text.

---

## 3. OTP screens: `attemptsLeft`

There are 5 tries per code. `attemptsLeft` is now sent on both the "send code" and "wrong code" responses.

**Sign-up email code**

- `POST /api/v1/public/auth/send-otp` `{ email }`
  - 200: `{ ok, email, expiresInSeconds, resendInSeconds, attemptsLeft: 5 }`
- `POST /api/v1/public/auth/verify-otp` `{ email, otp }`
  - 200: `{ verified: true, email, verificationToken }` (unchanged)
  - 400 wrong code: `{ error: "That code isn't right. 3 attempts left.", attemptsLeft: 3 }`
  - 429 out of tries: `{ error: "Too many wrong codes. Request a new code.", attemptsLeft: 0 }`

**Forgot-password code**

- `POST /api/v1/public/auth/forgot-password` `{ email }`
  - 200: `{ ok, email, expiresInSeconds, resendInSeconds, attemptsLeft: 5 }`
- `POST /api/v1/public/auth/reset-password`: wrong-code errors carry `attemptsLeft` exactly as above. The success response is described in section 4.

**Console use:** show "3 attempts left" from the number instead of parsing the error text. At `attemptsLeft: 0`, switch to "Request a new code".

Other errors (rate limits, expired code) don't include `attemptsLeft`. Treat a missing value as "unknown".

---

## 4. Password reset signs the user in

**Route:** `POST /api/v1/public/auth/reset-password` `{ email, otp, newPassword }`

A successful reset now returns a session, with the same body shape as `POST /api/v1/client/login`:

```json
{
  "ok": true,
  "signedIn": true,
  "token": "<client JWT>",
  "user": { "id": "…", "email": "…", "name": "…" },
  "tenant": { "…": "same fields as login" }
}
```

**Console use:** if `signedIn` is `true`, store `token` exactly as after login and go straight to the dashboard. No second sign-in is needed.

If the company is deactivated, the response is `{ "ok": true, "signedIn": false }`. The password **was** changed, so send the user to the sign-in screen, which explains the deactivation.

All older sessions for that account are still signed out by the reset, as before. Only this new session is valid.

---

## 5. Undoing a website scan

There are two kinds of website import, each with its own undo.

### 5a. First import: `POST /scrape`, undo with bulk delete

`POST /scrape` already returns `documents[]` with each new page's `id`. Keep those ids. To undo:

`POST /api/v1/client/workspace/documents/bulk-delete`

```json
{ "ids": ["doc-id-1", "doc-id-2"] }
```

- Takes 1 to 500 ids. Duplicates are ignored.
- Only deletes this company's own documents. Unknown ids are counted, not treated as errors.
- 200: `{ "requested": 2, "deleted": 2, "notFound": 0 }`
- 400: when `ids` is missing or empty, has more than 500 entries, or contains something that isn't an id.

This deletes whatever ids you send, including pages edited since. If the screen should protect edited pages, compare `updatedAt` with `createdAt` first, or only offer the undo right after the import.

Bulk delete is also handy for multi-select delete on the Documents page.

### 5b. Website sync (Sync now / weekly): undo a run

`POST /crawl-source/sync` and the weekly refresh create a **sync run**. Each run now records exactly which pages it added.

**Check if a run can be undone:** `GET /api/v1/client/workspace/crawl-runs/:id` now also returns:

| Field | Meaning |
|---|---|
| `undoable` | `true` when the run finished, hasn't been undone, and its added pages are known. Show the Undo button only when this is `true`. |
| `report.createdIds` | ids of the pages this run added |
| `report.undo` | present once undone: `{ at, deleted, keptEdited, alreadyGone, notRestored: { updated, removed } }` |

`GET /crawl-runs` (the list) is unchanged. Open a run to see `undoable`.

**Undo:** `POST /api/v1/client/workspace/crawl-runs/:id/undo` (no body)

```json
{
  "runId": "…",
  "undoneAt": "2026-12-21T10:00:00.000Z",
  "deleted": 18,
  "keptEdited": 2,
  "alreadyGone": 1,
  "notRestored": { "updated": 4, "removed": 0 }
}
```

What the numbers mean:

- `deleted`: pages the run added that are now removed.
- `keptEdited`: pages the run added but someone changed afterwards (title, text, category or which bot uses them). These are **kept** on purpose.
- `alreadyGone`: pages the run added that were already deleted.
- `notRestored.updated` / `notRestored.removed`: pages the run changed or removed. Undo **cannot** bring back their old version, because the run kept no copy. Tell the user, e.g. "4 updated pages keep their new text."

Errors (body `{ error }`):

- 404: run not found (or belongs to another company).
- 409, any of:
  - "Only a finished sync can be undone": still running, or failed.
  - "This sync has already been undone": a run can be undone once.
  - "This sync ran before undo was available, so its pages cannot be undone": a run from before this change that added pages.

After either undo, the bot stops using the deleted pages immediately. Readiness and starter questions refresh in the background, as after any delete.

---

## Deployment notes (backend)

- **Database migration:** `20261221100000_document_page_count` adds `TenantDocument.sourcePageCount` (nullable integer, 1 to 10000). Run `prisma migrate deploy` before starting the new API. It has been applied to the local dev database only. Older API code keeps working with the new column.
- **No migration** is needed for scan undo: the added ids are stored in the existing `TenantCrawlRun.report` JSON.
- The API containers must be **rebuilt** for any of this to appear.
- **Older data:**
  - PDFs uploaded before this change have `pageCount: null`.
  - Syncs run before this change show `undoable: false` if they added pages.
