const crypto = require('crypto');
const { Prisma } = require('@prisma/client');
const { encrypt, decrypt, encryptionConfigured } = require('../../utils/encryption');
const { publicAgent } = require('./netGuard');
const { logger } = require('../../lib/logger');

// Bring-your-own-key (BYOK) credential helper, shared by every integration a
// company connects with its OWN credential: HubSpot (Private App token), Zoho
// CRM and Zoho Desk (the company's own Self Client), Freshdesk (API key) and
// Google Sheets (an Apps Script web app in the company's own sheet). KGT holds
// no provider app and no provider secret; this module is the one place that
// decides how a pasted credential is checked, stored, called with and shown.
//
// Rules it enforces, so each provider module does not re-invent them:
//   1. Format first. A pasted value is trimmed and checked against the shape
//      the provider issues BEFORE any network call, so a typo gets a clear
//      message and junk never reaches a provider.
//   2. Sealed at rest. Every secret goes through AES-256-GCM (utils/encryption)
//      before it touches the database; nothing here stores plaintext.
//   3. Never shown, never logged. Responses carry only "connected", the account
//      label and the last 4 characters (credentialHint). Error messages are
//      rebuilt in plain words and scrubbed of anything token-shaped, and the
//      provider's raw response body is never surfaced or logged.
//   4. Allowlisted hosts only. Outbound calls go to the official provider hosts
//      (or the company's own *.freshdesk.com / script.google.com), over https,
//      through the public-only dispatcher (shared/netGuard) so DNS cannot point
//      a call at the server's own network; redirects are followed by hand and
//      each hop is re-checked against the same allowlist.
//   5. Outcome recorded. lastVerifiedAt / lastError on the integration row say
//      whether the key last worked, in words the company can act on.

const MAX_PASTED_LENGTH = 1024;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 3;

class CredentialError extends Error {
  /**
   * @param {string} message plain words, safe to show the company
   * @param {number} statusCode HTTP status for our own API response
   * @param {{ code?: string, retryable?: boolean, authFailure?: boolean, providerStatus?: number, field?: string }} [opts]
   *   field: which pasted form field is wrong (missing / invalid_format), so the screen can highlight it
   */
  constructor(message, statusCode = 400, { code = 'invalid_credential', retryable = false, authFailure = false, providerStatus, field } = {}) {
    super(message);
    this.name = 'CredentialError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = retryable;
    this.authFailure = authFailure;
    if (providerStatus !== undefined) this.providerStatus = providerStatus;
    if (field) this.field = field;
  }
}

// ── Allowed hosts ────────────────────────────────────────────────────────────

const ZOHO_HOSTS = new Set([
  // accounts (token minting / revoke), per data centre
  'accounts.zoho.com', 'accounts.zoho.in', 'accounts.zoho.eu', 'accounts.zoho.com.au',
  'accounts.zoho.jp', 'accounts.zohocloud.ca', 'accounts.zoho.sa',
  // CRM API
  'www.zohoapis.com', 'www.zohoapis.in', 'www.zohoapis.eu', 'www.zohoapis.com.au',
  'www.zohoapis.jp', 'www.zohoapis.ca', 'www.zohoapis.sa',
  // Desk API
  'desk.zoho.com', 'desk.zoho.in', 'desk.zoho.eu', 'desk.zoho.com.au',
  'desk.zoho.jp', 'desk.zohocloud.ca', 'desk.zoho.sa'
]);

const ALLOWED = {
  zoho: { exact: ZOHO_HOSTS },
  hubspot: { exact: new Set(['api.hubapi.com']) },
  // <account>.freshdesk.com — exactly one label in front, nothing else.
  freshdesk: { pattern: /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.freshdesk\.com$/ },
  // The web app lives on script.google.com; Apps Script answers with a redirect
  // to script.googleusercontent.com, which serves the reply body.
  apps_script: { exact: new Set(['script.google.com', 'script.googleusercontent.com']) },
  // Email Connection with the company's own OAuth client: token, revoke and send hosts.
  google_mail: { exact: new Set(['oauth2.googleapis.com', 'gmail.googleapis.com']) },
  microsoft_mail: { exact: new Set(['login.microsoftonline.com', 'graph.microsoft.com']) }
};

/**
 * True when url is https, on the default port, carries no user:pass, and its
 * host is one the given provider is allowed to reach.
 * @param {string} url
 * @param {'zoho'|'hubspot'|'freshdesk'|'apps_script'|'google_mail'|'microsoft_mail'} provider
 */
function isAllowedUrl(url, provider) {
  const rule = ALLOWED[provider];
  if (!rule) return false;
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (rule.exact && rule.exact.has(host)) return true;
  if (rule.pattern && rule.pattern.test(host)) return true;
  return false;
}

function assertAllowedUrl(url, provider) {
  if (!isAllowedUrl(url, provider)) {
    throw new CredentialError('That address is not one this integration is allowed to call.', 400, { code: 'host_not_allowed' });
  }
}

// ── Pasted values: shape checks ──────────────────────────────────────────────

/**
 * A pasted value, trimmed; refuses empty, over-long or multi-part input (a
 * space or line break inside usually means two things were pasted at once).
 */
function readPasted(value, label, field) {
  const s = String(value ?? '').trim();
  if (!s) throw new CredentialError(`${label} is missing.`, 400, { code: 'missing', field });
  if (s.length > MAX_PASTED_LENGTH) throw new CredentialError(`${label} is too long — check that only the ${label} was pasted.`, 400, { code: 'invalid_format', field });
  if (/\s/.test(s)) throw new CredentialError(`${label} must not contain spaces or line breaks — check that only the ${label} was pasted.`, 400, { code: 'invalid_format', field });
  return s;
}

// The request-body field each credential kind is pasted into (for `field` on errors).
const FIELD_OF_KIND = Object.freeze({
  hubspotToken: 'token',
  zohoClientId: 'clientId',
  zohoClientSecret: 'clientSecret',
  zohoGrantCode: 'code',
  zohoDeskOrgId: 'orgId',
  freshdeskApiKey: 'apiKey',
  googleClientId: 'clientId',
  googleClientSecret: 'clientSecret',
  microsoftClientId: 'clientId',
  microsoftClientSecret: 'clientSecret',
  microsoftTenant: 'directoryId'
});

const FORMATS = {
  // HubSpot Private App access token: pat-<region>-<id>, e.g. pat-na1-<uuid>,
  // pat-eu1-… The part after the region is kept loose on purpose: this only
  // catches typos, HubSpot itself decides whether the token is valid.
  hubspotToken: {
    label: 'HubSpot access token',
    re: /^pat-[a-z]{2,3}\d{1,2}-[A-Za-z0-9-]{20,200}$/,
    hint: 'It starts with "pat-" — copy it from your HubSpot Private App (Settings → Integrations → Private Apps, or Development → Legacy apps) → Auth → Access token.'
  },
  // Zoho Self Client: Client ID 1000.<id>, Client Secret hex/alphanumeric.
  zohoClientId: {
    label: 'Zoho Client ID',
    re: /^1000\.[A-Z0-9]{16,64}$/i,
    hint: 'It starts with "1000." — copy it from the Zoho API Console → Self Client → Client Secret tab.'
  },
  zohoClientSecret: {
    label: 'Zoho Client Secret',
    re: /^[A-Za-z0-9]{20,100}$/,
    hint: 'Copy it from the Zoho API Console → Self Client → Client Secret tab.'
  },
  // Self Client grant code: 1000.<hex>.<hex>, valid for the few minutes chosen when generated.
  zohoGrantCode: {
    label: 'Zoho code',
    re: /^1000\.[a-f0-9]{16,80}\.[a-f0-9]{16,80}$/i,
    hint: 'It starts with "1000." — generate it in the Zoho API Console → Self Client → Generate Code, then paste it within its time limit.'
  },
  // Zoho Desk organisation id: digits.
  zohoDeskOrgId: {
    label: 'Zoho Desk organization ID',
    re: /^\d{5,20}$/,
    hint: 'Find it in Zoho Desk → Setup → Developer Space → API.'
  },
  freshdeskApiKey: {
    label: 'Freshdesk API key',
    re: /^[A-Za-z0-9]{12,64}$/,
    hint: 'Find it in Freshdesk → your profile picture → Profile settings → View API key.'
  },
  // Email Connection: the company's own Google Cloud OAuth client.
  googleClientId: {
    label: 'Google Client ID',
    re: /^\d{5,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/,
    hint: 'It ends in ".apps.googleusercontent.com" — copy it from Google Cloud Console → APIs & Services → Credentials → your OAuth client (type Web application).'
  },
  googleClientSecret: {
    label: 'Google Client Secret',
    re: /^(?:GOCSPX-[A-Za-z0-9_-]{20,80}|[A-Za-z0-9_-]{24})$/,
    hint: 'It usually starts with "GOCSPX-" — copy it from the same OAuth client in Google Cloud Console.'
  },
  // Email Connection: the company's own Microsoft Entra app registration.
  microsoftClientId: {
    label: 'Microsoft Application (client) ID',
    re: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    hint: 'Copy it from Microsoft Entra admin center → App registrations → your app → Overview → Application (client) ID.'
  },
  microsoftClientSecret: {
    label: 'Microsoft client secret',
    re: /^[A-Za-z0-9_~.-]{20,100}$/,
    hint: 'Copy the secret Value (not the Secret ID) from App registrations → your app → Certificates & secrets.'
  },
  microsoftTenant: {
    label: 'Microsoft Directory (tenant) ID',
    re: /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|common|organizations|consumers|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/i,
    hint: 'Copy it from App registrations → your app → Overview → Directory (tenant) ID, or leave it empty for "common".'
  }
};

/**
 * A pasted credential, trimmed and checked against its provider's shape.
 * @param {keyof FORMATS} kind
 * @returns {string}
 * @throws {CredentialError} 400 with a plain-words hint when the shape is wrong
 */
function validateFormat(kind, value) {
  const f = FORMATS[kind];
  if (!f) throw new Error(`unknown credential kind ${kind}`);
  const field = FIELD_OF_KIND[kind];
  const s = readPasted(value, f.label, field);
  if (!f.re.test(s)) {
    throw new CredentialError(`That doesn't look like a ${f.label}. ${f.hint}`, 400, { code: 'invalid_format', field });
  }
  return s;
}

/**
 * The company's Freshdesk account as https://<account>.freshdesk.com. Accepts
 * "acme", "acme.freshdesk.com" or a pasted "https://acme.freshdesk.com/…".
 */
function normalizeFreshdeskDomain(value) {
  let s = readPasted(value, 'Freshdesk domain', 'freshdeskDomain').toLowerCase();
  s = s.replace(/^https?:\/\//, '').split(/[/?#]/)[0];
  const host = s.includes('.') ? s : `${s}.freshdesk.com`;
  const url = `https://${host}`;
  if (!isAllowedUrl(url, 'freshdesk')) {
    throw new CredentialError('Enter your Freshdesk address, e.g. yourcompany.freshdesk.com.', 400, { code: 'invalid_format', field: 'freshdeskDomain' });
  }
  return url;
}

/**
 * A deployed Apps Script web app URL, without query or fragment:
 *   https://script.google.com/macros/s/<id>/exec
 *   https://script.google.com/a/macros/<workspace-domain>/s/<id>/exec
 */
function normalizeAppsScriptUrl(value) {
  const s = readPasted(value, 'Web app URL', 'webAppUrl');
  let u;
  try { u = new URL(s); } catch {
    throw new CredentialError('That is not a web address. Paste the Web app URL shown after Deploy → New deployment.', 400, { code: 'invalid_format' });
  }
  const ok = u.protocol === 'https:' && !u.port && !u.username && !u.password
    && u.hostname.toLowerCase() === 'script.google.com'
    && /^\/(?:a\/macros\/[a-z0-9.-]+|macros)\/s\/[A-Za-z0-9_-]{20,200}\/exec$/i.test(u.pathname);
  if (!ok) {
    const dev = /\/dev$/.test(u.pathname) ? ' The address ends in /dev — use the deployed one that ends in /exec.' : '';
    throw new CredentialError(`That is not an Apps Script web app address. It should look like https://script.google.com/macros/s/…/exec.${dev}`, 400, { code: 'invalid_format' });
  }
  return `https://script.google.com${u.pathname}`;
}

/** A fresh random secret KGT generates (e.g. the Apps Script shared secret): 32 bytes, base64url. */
function generateSharedSecret() {
  return crypto.randomBytes(32).toString('base64url');
}

/** Constant-time comparison of two secrets. */
function secretsEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// ── Sealing ──────────────────────────────────────────────────────────────────

function assertCanSeal() {
  if (!encryptionConfigured()) {
    // Server misconfiguration, not the company's fault; never store plaintext instead.
    throw new CredentialError('This server cannot store keys safely right now. Please contact support.', 503, { code: 'encryption_unavailable' });
  }
}

/** Encrypt a secret for storage; null/empty stays null. */
function seal(value) {
  if (value === null || value === undefined || value === '') return null;
  assertCanSeal();
  return encrypt(String(value));
}

/**
 * Decrypt a stored secret. Returns null for an empty column or one that no
 * longer decrypts (key rotated, value tampered) — the caller then treats the
 * integration as needing a reconnect. Nothing about the value is logged.
 */
function unseal(stored, context = {}) {
  if (!stored) return null;
  try {
    return decrypt(stored);
  } catch {
    logger.warn('stored integration credential could not be decrypted', { ...context });
    return null;
  }
}

/** The last 4 characters, for display ("•••• a1b2"). Never more. */
function credentialHint(value) {
  const s = String(value ?? '');
  return s.length >= 8 ? s.slice(-4) : null;
}

// ── Scrubbing ────────────────────────────────────────────────────────────────

// [pattern, replacement]. Order matters: whole URLs and headers go before the
// bare token shapes they may contain.
const TOKEN_PATTERNS = [
  [/https:\/\/script\.google(?:usercontent)?\.com\/[^\s"']+/gi, '[redacted]'],   // a web app URL is itself a capability
  [/\b(Bearer|Zoho-oauthtoken|Basic)\s+[^\s,;"']+/gi, '$1 [redacted]'],           // auth headers
  [/\b((?:access|refresh)_token|client_secret|client_id|code|secret|api_?key|password)=([^&\s"']+)/gi, '$1=[redacted]'],
  [/pat-[a-z]{2,3}\d{1,2}-[0-9a-f-]{20,}/gi, '[redacted]'],                       // HubSpot private app token
  [/1000\.[A-Za-z0-9]{8,}(?:\.[A-Za-z0-9]{8,})*/g, '[redacted]'],                // Zoho client id / codes / tokens
  [/GOCSPX-[A-Za-z0-9_-]{10,}/g, '[redacted]'],                                   // Google client secret
  [/\bya29\.[A-Za-z0-9._-]{10,}/g, '[redacted]'],                                // Google access token
  [/\b1\/\/[A-Za-z0-9._-]{10,}/g, '[redacted]']                                   // Google refresh token
];

/**
 * Text with every token-shaped piece and each given secret replaced by
 * "[redacted]". Use on anything derived from an error before it is logged or
 * stored.
 * @param {string} text
 * @param {Array<string|null|undefined>} [secrets] the actual values in play
 */
function redact(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets) {
    if (s && String(s).length >= 4) out = out.split(String(s)).join('[redacted]');
  }
  for (const [re, replacement] of TOKEN_PATTERNS) out = out.replace(re, replacement);
  return out;
}

// ── Outbound calls ───────────────────────────────────────────────────────────

/**
 * One request to an allowlisted provider host. https only, a timeout, the
 * public-only dispatcher, redirects followed by hand (each hop re-checked; a
 * 301/302/303 becomes a GET, as browsers and Apps Script expect). Never puts
 * the provider's body into an error.
 *
 * @param {object} o
 * @param {'zoho'|'hubspot'|'freshdesk'|'apps_script'} o.provider
 * @param {string} o.url
 * @param {string} [o.method]
 * @param {object} [o.headers]
 * @param {object|URLSearchParams|string} [o.body] objects are sent as JSON
 * @param {string} o.label what this call is, in words ("HubSpot token check")
 * @param {number} [o.timeoutMs]
 * @param {Function} [o.fetchImpl]
 * @param {boolean} [o.returnClientErrors] return 400–499 replies (except 429) instead of
 *   throwing, so the caller can read an OAuth token endpoint's { error } word itself
 * @returns {Promise<{ status: number, data: any, headers: Headers }>} data is parsed JSON, else text, else null
 * @throws {CredentialError}
 */
async function providerRequest({ provider, url, method = 'GET', headers = {}, body, label, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch, returnClientErrors = false }) {
  let payload;
  const h = { accept: 'application/json', ...headers };
  if (body instanceof URLSearchParams) { payload = body.toString(); h['content-type'] = h['content-type'] || 'application/x-www-form-urlencoded'; }
  else if (typeof body === 'string') payload = body;
  else if (body !== undefined && body !== null) { payload = JSON.stringify(body); h['content-type'] = h['content-type'] || 'application/json'; }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let current = url;
  let m = method;
  try {
    for (let hop = 0; ; hop++) {
      assertAllowedUrl(current, provider);
      let res;
      try {
        res = await fetchImpl(current, {
          method: m, headers: h, body: m === 'GET' || m === 'HEAD' ? undefined : payload,
          redirect: 'manual', signal: controller.signal, dispatcher: publicAgent
        });
      } catch (err) {
        if (err instanceof CredentialError) throw err;
        const timedOut = err?.name === 'AbortError';
        throw new CredentialError(
          timedOut ? `${label}: the provider took too long to answer. Please try again.` : `${label}: could not reach the provider. Please try again.`,
          502, { code: timedOut ? 'timeout' : 'unreachable', retryable: true }
        );
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        if (hop >= MAX_REDIRECTS) throw new CredentialError(`${label}: too many redirects.`, 502, { code: 'provider_error' });
        const next = new URL(res.headers.get('location'), current).toString();
        if (!isAllowedUrl(next, provider)) throw new CredentialError(`${label}: the provider redirected somewhere this integration may not go.`, 502, { code: 'host_not_allowed' });
        if (res.status !== 307 && res.status !== 308) { m = 'GET'; delete h['content-type']; }
        current = next;
        continue;
      }

      let data = null;
      const text = await res.text().catch(() => '');
      if (text) { try { data = JSON.parse(text); } catch { data = text; } }

      if (returnClientErrors && res.status >= 400 && res.status < 500 && res.status !== 429) {
        return { status: res.status, data, headers: res.headers };
      }
      if (res.status === 401 || res.status === 403) {
        throw new CredentialError(`${label}: the key was rejected. Check it was copied in full and has the permissions listed in the setup steps.`, 400, { code: 'rejected', authFailure: true, providerStatus: res.status });
      }
      if (res.status === 429) throw new CredentialError(`${label}: the provider is limiting requests right now. Please try again in a minute.`, 502, { code: 'rate_limited', retryable: true, providerStatus: 429 });
      if (res.status >= 500) throw new CredentialError(`${label}: the provider had a problem (${res.status}). Please try again.`, 502, { code: 'provider_error', retryable: true, providerStatus: res.status });
      if (res.status >= 400) throw new CredentialError(`${label}: the provider refused the request (${res.status}).`, 400, { code: 'provider_refused', providerStatus: res.status });
      return { status: res.status, data, headers: res.headers };
    }
  } finally {
    clearTimeout(timer);
  }
}

// ── Recording the outcome ────────────────────────────────────────────────────

/**
 * The plain-words message to store/show for an error, scrubbed. A
 * CredentialError's own message is already plain; anything else gets a
 * generic line (its raw message may hold provider text).
 */
function plainMessage(err, secrets = []) {
  if (err instanceof CredentialError) return redact(err.message, secrets).slice(0, 300);
  if (err && typeof err.message === 'string' && (err.name === 'CrmError' || err.name === 'HelpdeskError')) {
    // Our own provider-module errors (CrmError, HelpdeskError) carry safe messages.
    return redact(err.message, secrets).slice(0, 300);
  }
  return 'Something went wrong while talking to the provider. Please try again.';
}

/** The lastError JSON for an error: { message, statusCode?, code?, at }. */
function errorRecord(err, secrets = []) {
  const rec = { message: plainMessage(err, secrets), at: new Date().toISOString() };
  const status = err?.providerStatus ?? err?.statusCode;
  if (Number.isInteger(status)) rec.statusCode = status;
  if (typeof err?.code === 'string') rec.code = err.code;
  return rec;
}

/** Prisma data for "the key just worked". */
function verifiedData(extra = {}) {
  return { lastVerifiedAt: new Date(), lastError: Prisma.DbNull, ...extra };
}

/** Prisma data for "the key just failed". */
function failedData(err, secrets = []) {
  return { lastError: errorRecord(err, secrets) };
}

/**
 * Record a verify/sync outcome on an integration row without ever throwing
 * (a bookkeeping failure must not mask the real result).
 * @param {object} delegate e.g. prisma.tenantCRMIntegration
 * @param {object} where a unique filter, e.g. { tenantId }
 * @param {Error|null} err null on success
 */
async function recordOutcome(delegate, where, err, { secrets = [], extra = {} } = {}) {
  try {
    await delegate.updateMany({ where, data: err ? failedData(err, secrets) : verifiedData(extra) });
  } catch (e) {
    logger.warn('could not record integration status', { code: e?.code });
  }
}

/**
 * The credential problem inside a sync error, or null when the error is about
 * the data (one bad record) or a passing outage — those must not mark the whole
 * connection as needing attention. A missing-permission refusal is reworded.
 */
const NOT_KEY_PROBLEMS = new Set(['timeout', 'unreachable', 'rate_limited', 'provider_error', 'provider_refused']);

function credentialProblem(err) {
  if (!err) return null;
  // A CredentialError is about the key unless it is a passing outage (timeout,
  // rate limit, provider 5xx) or the provider refusing one request's data.
  if (err instanceof CredentialError) return err.retryable || NOT_KEY_PROBLEMS.has(err.code) ? null : err;
  // A permission refusal (missing scope, or 403 from the provider's API) is a
  // problem with what the connection may do, whatever else the error says.
  if (/OAUTH_SCOPE_MISMATCH|MISSING_SCOPES|NO_PERMISSION|\(403\b/.test(String(err.message || ''))) {
    return new CredentialError('The provider refused because the connection is missing a permission. Connect again with the permissions listed in the setup steps.', 400, { code: 'missing_scope' });
  }
  return err.authFailure ? err : null;
}

/**
 * After a sync: a success clears lastError; a credential problem records it;
 * any other failure leaves the row as it was. Never throws.
 */
async function recordSyncOutcome(delegate, where, err) {
  if (!err) return recordOutcome(delegate, where, null);
  const problem = credentialProblem(err);
  if (problem) return recordOutcome(delegate, where, problem);
  return undefined;
}

// ── What the dashboard may see ───────────────────────────────────────────────

const LEGACY_MODES = new Set(['oauth']);

/**
 * The only shape of an integration's credential state that leaves the API.
 * No secret, token, URL or client id — only whether it works and how to tell
 * which account it is.
 *
 * @param {object|null} row the integration row (or null when none)
 * @param {{ hasCredential: boolean, mode?: string }} o hasCredential: the row holds a usable sealed credential
 * @returns {{ status: 'connected'|'not_connected'|'needs_attention', connected: boolean, authMode: string|null,
 *            accountLabel: string|null, credentialHint: string|null, lastVerifiedAt: Date|null,
 *            lastError: { message: string, at: string }|null, needsReconnect: boolean }}
 */
// The words the dashboard shows for each status, so every integration says the same thing.
const STATUS_LABELS = Object.freeze({
  connected: 'Connected',
  not_connected: 'Not connected',
  needs_attention: 'Needs attention'
});

/**
 * connectionView plus the words to show: statusLabel ("Connected" / "Not
 * connected" / "Needs attention") and lastWorkedAt (when the key last worked;
 * the same moment as lastVerifiedAt, named for the dashboard).
 */
function connectionView(row, opts = {}) {
  const view = connectionState(row, opts);
  return { ...view, statusLabel: STATUS_LABELS[view.status], lastWorkedAt: view.lastVerifiedAt };
}

function connectionState(row, { hasCredential, mode } = {}) {
  const authMode = mode ?? row?.authMode ?? row?.mode ?? null;
  const base = {
    authMode: row ? authMode : null,
    accountLabel: row?.accountLabel ?? null,
    credentialHint: row?.credentialHint ?? null,
    lastVerifiedAt: row?.lastVerifiedAt ?? null,
    lastError: row?.lastError?.message ? { message: String(row.lastError.message), at: row.lastError.at ?? null } : null,
    needsReconnect: false
  };
  if (!row || !hasCredential) return { ...base, status: 'not_connected', connected: false };
  if (LEGACY_MODES.has(authMode)) {
    return {
      ...base, status: 'needs_attention', connected: false, needsReconnect: true,
      lastError: { message: 'This connection used the old sign-in, which is no longer supported. Disconnect and connect again with your own key.', at: null }
    };
  }
  const errAt = base.lastError?.at ? Date.parse(base.lastError.at) : NaN;
  const okAt = base.lastVerifiedAt ? new Date(base.lastVerifiedAt).getTime() : NaN;
  const failingNow = base.lastError && (Number.isNaN(okAt) || Number.isNaN(errAt) || errAt >= okAt);
  if (failingNow) return { ...base, status: 'needs_attention', connected: true };
  return { ...base, status: 'connected', connected: true, lastError: null };
}

module.exports = {
  CredentialError,
  // hosts
  isAllowedUrl,
  assertAllowedUrl,
  // pasted values
  readPasted,
  validateFormat,
  normalizeFreshdeskDomain,
  normalizeAppsScriptUrl,
  generateSharedSecret,
  secretsEqual,
  // storage
  seal,
  unseal,
  credentialHint,
  assertCanSeal,
  // scrubbing + calls
  redact,
  providerRequest,
  // outcome
  plainMessage,
  errorRecord,
  verifiedData,
  failedData,
  recordOutcome,
  credentialProblem,
  recordSyncOutcome,
  // view
  connectionView,
  STATUS_LABELS
};
