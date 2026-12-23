const crypto = require('crypto');
const { CredentialError, providerRequest, redact } = require('./shared/byokCredentials');

// Google / Microsoft "send-only" email OAuth — the protocol layer for Feature
// 10. Pure and network-injectable (fetchImpl): no database here, so
// services/emailConnection.js owns storage and this stays unit-testable.
//
// Bring your own key: every call is made with the COMPANY's own OAuth client
// (a Google Cloud OAuth client, or a Microsoft Entra app registration in its own
// directory), passed in as `client`. KGT has no Google or Microsoft app and
// reads no client id or secret from its environment.
//
// Send-only by design:
//   - Google: scope https://www.googleapis.com/auth/gmail.send (cannot read
//     mail), sent via the Gmail API users.messages.send.
//   - Microsoft: scope Mail.Send, sent via Microsoft Graph /me/sendMail.
// Both also request `openid email` so we learn the connected mailbox address
// (used as the From) and offline access so we get a refresh token.

const PROVIDERS = ['google', 'microsoft'];
const EXPIRY_SKEW_MS = 60 * 1000;

const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/gmail.send openid email';
const MICROSOFT_SCOPE = 'openid email offline_access https://graph.microsoft.com/Mail.Send';

class EmailOAuthError extends Error {
  // code: a stable word for the dashboard, when one applies.
  constructor(message, statusCode = 502, { retryable = false, code, authFailure = false } = {}) {
    super(message);
    this.name = 'EmailOAuthError';
    this.statusCode = statusCode;
    this.retryable = retryable;
    this.authFailure = authFailure;
    if (code) this.code = code;
  }
}

function isProvider(p) {
  return PROVIDERS.includes(String(p || '').trim().toLowerCase());
}

const label = (provider) => (provider === 'google' ? 'Google' : 'Microsoft');

/** The Microsoft directory to sign in against: the company's own, else "common". */
function msTenantOf(client) {
  const t = String(client?.msTenant || '').trim();
  // Already format-checked when pasted; checked again because it goes into a URL path.
  return /^[A-Za-z0-9.-]{1,120}$/.test(t) ? t : 'common';
}

// Per-provider endpoints and scope. Hosts are fixed; nothing comes from env.
function providerMeta(provider, client = {}) {
  if (provider === 'google') {
    return {
      label: 'Google',
      net: 'google_mail',
      authEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      revokeEndpoint: 'https://oauth2.googleapis.com/revoke',
      scope: GOOGLE_SCOPE,
      extraAuthParams: { access_type: 'offline', prompt: 'consent' }
    };
  }
  if (provider === 'microsoft') {
    const tenant = msTenantOf(client);
    return {
      label: 'Microsoft',
      net: 'microsoft_mail',
      authEndpoint: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
      tokenEndpoint: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      revokeEndpoint: null,
      scope: MICROSOFT_SCOPE,
      extraAuthParams: { prompt: 'consent', response_mode: 'query' }
    };
  }
  throw new EmailOAuthError(`Unknown email provider: ${provider}`, 400, { code: 'invalid_provider' });
}

function assertClient(provider, client) {
  if (!client?.clientId || !client?.clientSecret) {
    throw new EmailOAuthError(`The ${label(provider)} OAuth client is missing. Connect again with your own client ID and secret.`, 400, { code: 'missing', authFailure: true });
  }
}

/**
 * The consent URL to send the company's browser to, for ITS OWN client.
 * `state` is our signed token binding the callback to a tenant+provider;
 * `redirectUri` must be registered on the company's OAuth client.
 */
function authorizeUrl(provider, { client, state, redirectUri }) {
  const m = providerMeta(provider, client);
  if (!client?.clientId) throw new EmailOAuthError(`The ${m.label} client ID is missing.`, 400, { code: 'missing' });
  const params = new URLSearchParams({
    client_id: client.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: m.scope,
    state,
    ...m.extraAuthParams
  });
  return `${m.authEndpoint}?${params.toString()}`;
}

// The mailbox address from an OIDC id_token, without verifying the signature —
// we only use it as a display/From hint and it arrives over TLS straight from
// the provider's token endpoint, never from the client.
function emailFromIdToken(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    return payload.email || payload.preferred_username || payload.upn || null;
  } catch {
    return null;
  }
}

/** A token endpoint's error word (OAuth { error }) in plain words. */
function tokenError(provider, data, { refresh }) {
  const e = String(data?.error || '').toLowerCase();
  const desc = String(data?.error_description || '');
  const L = label(provider);
  if (e === 'invalid_client' || e === 'unauthorized_client' || /AADSTS7000215|AADSTS700016|AADSTS7000222/.test(desc)) {
    return new EmailOAuthError(refresh
      ? `${L} no longer accepts the saved OAuth client — its secret may have been changed, expired or deleted. Connect again with your current client ID and secret.`
      : `${L} did not accept this client ID and secret. Check both were copied from the same OAuth client${provider === 'microsoft' ? ' (the secret Value, not the Secret ID), and the directory (tenant) ID' : ''}.`,
    400, { code: refresh ? 'revoked' : 'invalid_client', authFailure: true });
  }
  if (e === 'invalid_grant') {
    return new EmailOAuthError(refresh
      ? `${L} no longer accepts the saved sign-in — access was removed, the password changed, or (for a Google client in "Testing") it expired after 7 days. Connect again.`
      : `${L} did not accept the sign-in code, or the redirect URI on your OAuth client does not match. Add the redirect URI shown in the setup steps to your client and try again.`,
    400, { code: refresh ? 'revoked' : 'code_expired', authFailure: true });
  }
  if (e === 'redirect_uri_mismatch' || /AADSTS50011/.test(desc)) {
    return new EmailOAuthError(`The redirect URI is not registered on your ${L} OAuth client. Add the redirect URI shown in the setup steps and try again.`, 400, { code: 'redirect_mismatch', authFailure: true });
  }
  const word = e.replace(/[^a-z_]/g, '').slice(0, 40);
  return new EmailOAuthError(`${L} refused the request${word ? ` (${word})` : ''}. Please try again.`, 400, { code: 'provider_refused' });
}

// One call to the token endpoint with the company's own client. A failure
// becomes an EmailOAuthError in plain words; no secret or provider body in it.
async function tokenRequest(provider, client, bodyParams, { fetchImpl, refresh }) {
  assertClient(provider, client);
  const m = providerMeta(provider, client);
  const params = new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, ...bodyParams });
  let res;
  try {
    res = await providerRequest({
      provider: m.net, url: m.tokenEndpoint, method: 'POST', body: params,
      label: `${m.label} sign-in`, fetchImpl, returnClientErrors: true
    });
  } catch (err) {
    if (err instanceof CredentialError) {
      throw new EmailOAuthError(err.message, err.statusCode, { retryable: err.retryable, code: err.code, authFailure: err.authFailure });
    }
    throw err;
  }
  const data = res.data && typeof res.data === 'object' ? res.data : null;
  if (res.status >= 400 || !data || data.error) throw tokenError(provider, data, { refresh });
  if (!data.access_token) {
    throw new EmailOAuthError(`${m.label} answered without an access token. Please try again.`, 502, { retryable: true, code: 'provider_error' });
  }
  return data;
}

/**
 * Exchange the authorization code for tokens with the company's own client.
 * Returns the refresh token (a connection with no refresh token is unusable,
 * so that's an error), the access token + expiry, the scope and the mailbox.
 */
async function exchangeCode(provider, { client, code, redirectUri, fetchImpl = fetch, now = Date.now() }) {
  if (!code) throw new EmailOAuthError('missing authorization code', 400, { code: 'missing' });
  const data = await tokenRequest(provider, client, { grant_type: 'authorization_code', code, redirect_uri: redirectUri }, { fetchImpl, refresh: false });
  if (!data.refresh_token) {
    throw new EmailOAuthError(`${label(provider)} did not return a lasting connection. Connect again and allow offline access.`, 400, { code: 'no_refresh_token' });
  }
  return {
    refreshToken: String(data.refresh_token),
    accessToken: String(data.access_token),
    tokenExpiry: new Date(now + (Number(data.expires_in) || 3600) * 1000),
    scope: data.scope ? String(data.scope) : null,
    email: emailFromIdToken(data.id_token)
  };
}

/** Mint a fresh access token from a refresh token, with the company's own client. */
async function refreshAccessToken(provider, { client, refreshToken, fetchImpl = fetch, now = Date.now() }) {
  if (!refreshToken) throw new EmailOAuthError('no refresh token on file', 400, { code: 'unreadable', authFailure: true });
  const data = await tokenRequest(provider, client, { grant_type: 'refresh_token', refresh_token: refreshToken }, { fetchImpl, refresh: true });
  return {
    accessToken: String(data.access_token),
    tokenExpiry: new Date(now + (Number(data.expires_in) || 3600) * 1000),
    // Google does not return a new refresh token on refresh; Microsoft may rotate it.
    refreshToken: data.refresh_token ? String(data.refresh_token) : null
  };
}

/**
 * Revoke a refresh token at the provider, so a removed connection stops working
 * there too. Google only (Microsoft has no per-token revoke for this flow).
 * Never throws; true when the provider confirmed it.
 */
async function revokeToken(provider, { refreshToken, fetchImpl = fetch }) {
  if (!refreshToken || provider !== 'google') return false;
  const m = providerMeta(provider);
  try {
    const res = await providerRequest({
      provider: m.net, url: m.revokeEndpoint, method: 'POST', body: new URLSearchParams({ token: refreshToken }),
      label: 'Google revoke', fetchImpl, returnClientErrors: true
    });
    return res.status < 400;
  } catch {
    return false;
  }
}

function isTokenFresh(tokenExpiry, now = Date.now()) {
  return !!tokenExpiry && new Date(tokenExpiry).getTime() - EXPIRY_SKEW_MS > now;
}

// RFC 2047 encode a header value only when it carries non-ASCII (so ASCII
// subjects stay readable in logs and clients).
function encodeHeader(value) {
  const s = String(value || '');
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7F]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
}

const addrList = (to) => (Array.isArray(to) ? to : [to]).filter(Boolean);

// A base64-bodied RFC 822 message for the Gmail API. Bodies are base64 so
// non-ASCII (e.g. Hindi) survives intact; multipart/alternative when both text
// and HTML are present.
function buildMimeMessage({ from, to, subject, text, html, replyTo }) {
  const b64 = (s) => Buffer.from(String(s || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const headers = [
    `From: ${from}`,
    `To: ${addrList(to).join(', ')}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0'
  ];
  if (html && text) {
    const boundary = `kgt_${crypto.randomBytes(12).toString('hex')}`;
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    const body = [
      `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', b64(text), '',
      `--${boundary}`, 'Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', b64(html), '',
      `--${boundary}--`, ''
    ].join('\r\n');
    return `${headers.join('\r\n')}\r\n\r\n${body}`;
  }
  const content = html || text || '';
  headers.push(`Content-Type: ${html ? 'text/html' : 'text/plain'}; charset="UTF-8"`, 'Content-Transfer-Encoding: base64');
  return `${headers.join('\r\n')}\r\n\r\n${b64(content)}`;
}

// One send call. 401 → authFailure (mint a new token once); 429/5xx → retryable.
async function httpSend(provider, url, { accessToken, body, fetchImpl }) {
  const m = providerMeta(provider);
  try {
    await providerRequest({
      provider: m.net, url, method: 'POST', headers: { authorization: `Bearer ${accessToken}` }, body,
      label: `${m.label} send`, fetchImpl
    });
  } catch (err) {
    if (err instanceof CredentialError) {
      throw new EmailOAuthError(redact(err.message), err.providerStatus === 401 ? 401 : (err.statusCode || 502), {
        retryable: err.retryable, code: err.code, authFailure: err.providerStatus === 401
      });
    }
    throw err;
  }
}

/**
 * Send one message with a valid access token, via the provider's send-only API.
 * @param {string} provider
 * @param {{ accessToken: string, from: string, to: string|string[], subject: string, text?: string, html?: string, replyTo?: string }} msg
 * @param {{ fetchImpl?: Function }} [opts]
 */
async function sendEmail(provider, { accessToken, from, to, subject, text, html, replyTo }, { fetchImpl = fetch } = {}) {
  if (!accessToken) throw new EmailOAuthError('no access token', 401, { authFailure: true });
  if (provider === 'google') {
    const raw = Buffer.from(buildMimeMessage({ from, to, subject, text, html, replyTo }), 'utf8')
      .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return httpSend(provider, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { accessToken, body: { raw }, fetchImpl });
  }
  if (provider === 'microsoft') {
    const body = {
      message: {
        subject: String(subject || ''),
        body: { contentType: html ? 'HTML' : 'Text', content: html || text || '' },
        toRecipients: addrList(to).map((address) => ({ emailAddress: { address } })),
        ...(replyTo ? { replyTo: [{ emailAddress: { address: replyTo } }] } : {})
      },
      saveToSentItems: false
    };
    return httpSend(provider, 'https://graph.microsoft.com/v1.0/me/sendMail', { accessToken, body, fetchImpl });
  }
  throw new EmailOAuthError(`Unknown email provider: ${provider}`, 400, { code: 'invalid_provider' });
}

module.exports = {
  PROVIDERS,
  GOOGLE_SCOPE,
  MICROSOFT_SCOPE,
  EmailOAuthError,
  isProvider,
  providerMeta,
  authorizeUrl,
  exchangeCode,
  refreshAccessToken,
  revokeToken,
  isTokenFresh,
  sendEmail,
  buildMimeMessage,
  emailFromIdToken
};
