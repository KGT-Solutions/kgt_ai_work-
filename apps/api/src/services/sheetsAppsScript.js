const { CredentialError, providerRequest } = require('./shared/byokCredentials');

// Google Sheets through the company's OWN Apps Script web app (BYOK). No KGT
// Google app, no Google sign-in, no Google token held by KGT:
//
//   1. KGT generates a small script with a random shared secret in it
//      (buildScript). The company pastes it into Extensions → Apps Script of
//      the sheet that should receive rows, and deploys it as a web app
//      (Execute as: Me, Who has access: Anyone).
//   2. The company pastes the web app URL back into KGT. KGT pings it with the
//      secret (ping); the script answers with the spreadsheet's name.
//   3. Each lead/ticket/chat event is POSTed to that URL with the secret
//      (appendRow); the script appends one row to its own spreadsheet.
//
// The script runs inside the company's Google account with the company's own
// permissions, and only answers requests that carry the secret. The company can
// stop it at any time by archiving the deployment — KGT cannot reach the sheet
// any other way. Protocol only: storage is services/sheetsSync.js.

const SCRIPT_VERSION = 1;
const APP_ID = 'kgt-orb-sheets';
const DEFAULT_TAB = 'KGT Orb';
const MAX_TAB_LEN = 100;
// Apps Script cold starts take a few seconds; appends wait on a lock.
const TIMEOUT_MS = 30000;

// The column order every event row follows (services/sheetsSync.eventToRow).
const HEADERS = ['Timestamp', 'Event', 'Email', 'Name / Kind', 'Summary / Query', 'Session', 'Bot'];

/** The tab rows go to: the company's chosen name, else "KGT Orb". */
function tabName(name) {
  const s = String(name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, MAX_TAB_LEN);
  return s || DEFAULT_TAB;
}

/**
 * The Apps Script source the company pastes into its sheet. The secret is the
 * only thing that differs between companies; it is a base64url string, so it
 * is safe inside a single-quoted JS literal.
 */
function buildScript(secret) {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(String(secret || ''))) throw new Error('buildScript needs a generated secret');
  return `/**
 * KGT Orb → Google Sheets (version ${SCRIPT_VERSION})
 *
 * Adds a row to this spreadsheet for each lead, ticket or chat event from your
 * KGT Orb assistant. It runs in your own Google account; KGT Orb has no other
 * access to your Google Drive or this sheet.
 *
 * Setup:
 *   1. In this spreadsheet: Extensions → Apps Script. Replace everything in
 *      Code.gs with this file, then save.
 *   2. Deploy → New deployment → type "Web app".
 *      Execute as: Me. Who has access: Anyone. Click Deploy and allow access.
 *   3. Copy the Web app URL (it ends in /exec) into KGT Orb → Integrations →
 *      Google Sheets.
 *
 * Keep this code private: the secret below is what lets KGT Orb add rows.
 * To stop KGT Orb at any time: Deploy → Manage deployments → Archive.
 */
var KGT_SECRET = '${secret}';
var DEFAULT_TAB = '${DEFAULT_TAB}';

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e && e.postData ? e.postData.contents : '');
  } catch (err) {
    return reply_({ ok: false, error: 'bad_request' });
  }
  if (!body || typeof body.secret !== 'string' || body.secret !== KGT_SECRET) {
    return reply_({ ok: false, error: 'bad_secret' });
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (body.action === 'ping') {
    return reply_({ ok: true, app: '${APP_ID}', version: ${SCRIPT_VERSION}, spreadsheet: ss.getName() });
  }
  if (body.action !== 'append') return reply_({ ok: false, error: 'unknown_action' });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var name = String(body.sheetName || DEFAULT_TAB).slice(0, 100);
    var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sheet.getLastRow() === 0 && Array.isArray(body.headers)) {
      sheet.appendRow(body.headers.map(asText_));
      sheet.setFrozenRows(1);
    }
    sheet.appendRow((Array.isArray(body.values) ? body.values : []).map(asText_));
  } finally {
    lock.releaseLock();
  }
  return reply_({ ok: true });
}

// Plain text only: a value starting with = + - @ is kept as text, never run
// as a formula (rows come from website visitors).
function asText_(v) {
  var s = String(v === null || v === undefined ? '' : v).slice(0, 2000);
  return /^[=+\\-@]/.test(s) ? "'" + s : s;
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
`;
}

// The web app answered, but not as our script would. Most often: the URL is of
// another script, the code was not replaced, or Google showed an error page.
const notOurScript = (label) => new CredentialError(
  `${label}: that web app is not the KGT Orb script. Paste the script from the setup steps into Code.gs, deploy it again, and copy the new Web app URL.`,
  400, { code: 'not_kgt_script', authFailure: true }
);

// One POST to the web app, with the company-facing meaning of each failure.
async function call(webAppUrl, payload, { label, fetchImpl }) {
  let res;
  try {
    res = await providerRequest({ provider: 'apps_script', url: webAppUrl, method: 'POST', body: payload, label, timeoutMs: TIMEOUT_MS, fetchImpl });
  } catch (err) {
    if (!(err instanceof CredentialError)) throw err;
    // Google sends a visitor to its sign-in page when the web app is not open
    // to "Anyone"; that redirect leaves the allowed hosts.
    if (err.code === 'host_not_allowed' || err.code === 'rejected') {
      throw new CredentialError(
        `${label}: Google asked for a sign-in, so the web app is not open to KGT Orb. In Apps Script: Deploy → Manage deployments → Edit, set "Who has access" to "Anyone", deploy, and try again.`,
        400, { code: 'not_public', authFailure: true, providerStatus: err.providerStatus }
      );
    }
    if (err.providerStatus === 404) {
      throw new CredentialError(
        `${label}: Google could not find that web app. It may have been archived or deleted — deploy the script again and paste the new Web app URL.`,
        400, { code: 'not_found', authFailure: true, providerStatus: 404 }
      );
    }
    throw err;
  }
  const data = res.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw notOurScript(label);
  if (data.ok === true) return data;
  if (data.error === 'bad_secret') {
    throw new CredentialError(
      `${label}: the script in your sheet has a different secret. Copy the latest script from KGT Orb into Code.gs, then Deploy → Manage deployments → Edit → New version.`,
      400, { code: 'secret_mismatch', authFailure: true }
    );
  }
  throw notOurScript(label);
}

/**
 * Check the web app is the KGT Orb script and holds this secret.
 * @returns {Promise<{ spreadsheet: string|null, version: number|null }>}
 */
async function ping({ webAppUrl, secret, fetchImpl = fetch }) {
  const label = 'Google Sheets check';
  const data = await call(webAppUrl, { secret, action: 'ping' }, { label, fetchImpl });
  if (data.app !== APP_ID) throw notOurScript(label);
  const spreadsheet = typeof data.spreadsheet === 'string' ? data.spreadsheet.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120) : '';
  return { spreadsheet: spreadsheet || null, version: Number.isInteger(data.version) ? data.version : null };
}

/** Append one row (already stringified) to the given tab. */
async function appendRow({ webAppUrl, secret, sheetName, values, fetchImpl = fetch }) {
  await call(webAppUrl, { secret, action: 'append', sheetName: tabName(sheetName), headers: HEADERS, values }, { label: 'Google Sheets row', fetchImpl });
  return { appended: true };
}

module.exports = {
  SCRIPT_VERSION,
  APP_ID,
  DEFAULT_TAB,
  HEADERS,
  tabName,
  buildScript,
  ping,
  appendRow
};
