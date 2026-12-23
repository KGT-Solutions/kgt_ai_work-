process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-sheets';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { seal, unseal } = require('../../src/services/shared/byokCredentials');

const sheetsSync = require('../../src/services/sheetsSync');
const appsScript = require('../../src/services/sheetsAppsScript');
const { getStatus, createScript, connectAppsScript, disconnect, saveSettings, syncEvent, sendTestRow, eventToRow, SheetsSyncError } = sheetsSync;

// Google Sheets through the company's OWN Apps Script web app (bring your own
// key): KGT generates the script with a fresh secret, the company deploys it in
// its sheet and pastes the web app URL back. No Google app, no Google token.
// The TenantSheetSync row and IntegrationEvent are in-memory; the web app is a
// fetch stub that behaves like the generated script.

const TENANT = { id: 't-sheets' };
const OTHER = { id: 't-other' };
const WEB_APP = `https://script.google.com/macros/s/${'A'.repeat(40)}/exec`;

function makePrisma(initial = null) {
  let row = initial;
  const events = [];
  return {
    events,
    get row() { return row; },
    tenantSheetSync: {
      findUnique: async () => row,
      update: async ({ data }) => { row = { ...row, ...data }; return row; },
      updateMany: async ({ data }) => { if (row) row = { ...row, ...data }; return { count: row ? 1 : 0 }; },
      upsert: async ({ create, update }) => { row = row ? { ...row, ...update } : { tenantId: TENANT.id, ...create }; return row; }
    },
    integrationEvent: { create: async ({ data }) => { events.push(data); return data; } }
  };
}

const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });

/** A web app that runs the KGT Orb script with this secret (Apps Script answers through a 302). */
function webApp(secret, { spreadsheet = 'Sales 2026', rows = [] } = {}) {
  let pending = null;
  const fetchImpl = async (url, init) => {
    if (url.startsWith('https://script.google.com/')) {
      const body = JSON.parse(init.body);
      if (body.secret !== secret) pending = { ok: false, error: 'bad_secret' };
      else if (body.action === 'ping') pending = { ok: true, app: appsScript.APP_ID, version: 1, spreadsheet };
      else { rows.push(body); pending = { ok: true }; }
      return reply(302, '', { location: 'https://script.googleusercontent.com/macros/echo?user_content_key=x' });
    }
    return reply(200, pending);
  };
  return { fetchImpl, rows };
}

const secretOf = (script) => /var KGT_SECRET = '([^']+)'/.exec(script)[1];

async function connected(prisma, { rows } = {}) {
  const { script, setupToken } = createScript(TENANT);
  const secret = secretOf(script);
  const app = webApp(secret, { rows });
  await connectAppsScript(TENANT, { webAppUrl: WEB_APP, setupToken }, { prisma, fetchImpl: app.fetchImpl });
  return { secret, app };
}

describe('the generated script', () => {
  test('holds a fresh secret, keeps visitor values as text, and only answers the secret', () => {
    const a = createScript(TENANT);
    const b = createScript(TENANT);
    assert.notEqual(secretOf(a.script), secretOf(b.script));
    assert.match(a.script, /body\.secret !== KGT_SECRET/);
    assert.match(a.script, /\^\[=\+\\-@\]/);
    assert.equal(a.steps.length, 4);
    assert.throws(() => appsScript.buildScript("x'; evil()"));
  });

  test('createScript stores nothing and its setupToken is sealed (the secret is not readable in it)', () => {
    const { script, setupToken } = createScript(TENANT);
    assert.ok(!setupToken.includes(secretOf(script)));
  });
});

describe('connectAppsScript', () => {
  test('pings the web app with the secret and stores URL and secret sealed', async () => {
    const prisma = makePrisma();
    const { secret } = await connected(prisma);
    assert.equal(prisma.row.mode, 'apps_script');
    assert.equal(unseal(prisma.row.webAppUrl), WEB_APP);
    assert.equal(unseal(prisma.row.sharedSecret), secret);
    assert.equal(prisma.row.accountLabel, 'Sales 2026 (Google Sheets)');
    const s = await getStatus(TENANT, { prisma });
    assert.equal(s.status, 'connected');
    assert.equal(s.enabled, true);
    const text = JSON.stringify(s);
    assert.ok(!text.includes(secret) && !text.includes('script.google.com/macros'));
  });

  test('an expired setup token, another company\'s, or none at all is refused', async () => {
    const prisma = makePrisma();
    const { setupToken } = createScript(TENANT, { now: Date.now() - 25 * 3600e3 });
    await assert.rejects(connectAppsScript(TENANT, { webAppUrl: WEB_APP, setupToken }, { prisma }), (e) => e.code === 'setup_expired');
    const other = createScript(OTHER);
    await assert.rejects(connectAppsScript(TENANT, { webAppUrl: WEB_APP, setupToken: other.setupToken }, { prisma }), (e) => e.code === 'setup_expired');
    await assert.rejects(connectAppsScript(TENANT, { webAppUrl: WEB_APP }, { prisma }), (e) => e.code === 'missing');
    await assert.rejects(connectAppsScript(TENANT, { webAppUrl: WEB_APP, setupToken: 'garbage' }, { prisma }), (e) => e.code === 'setup_expired');
    assert.equal(prisma.row, null);
  });

  test('the web app answers plainly when it is not ours, has another secret, is private or is gone', async () => {
    const prisma = makePrisma();
    const { setupToken } = createScript(TENANT);
    const go = (fetchImpl) => connectAppsScript(TENANT, { webAppUrl: WEB_APP, setupToken }, { prisma, fetchImpl });
    await assert.rejects(go(webApp('another-secret').fetchImpl), (e) => e.code === 'secret_mismatch');
    await assert.rejects(go(async () => reply(200, '<html>Google</html>')), (e) => e.code === 'not_kgt_script');
    await assert.rejects(go(async () => reply(302, '', { location: 'https://accounts.google.com/ServiceLogin' })), (e) => e.code === 'not_public');
    await assert.rejects(go(async () => reply(404, 'nope')), (e) => e.code === 'not_found');
    await assert.rejects(connectAppsScript(TENANT, { webAppUrl: 'https://evil.com/exec', setupToken }, { prisma }), (e) => e.code === 'invalid_format');
    assert.equal(prisma.row, null);
  });

  test('an old KGT Google-app row is replaced and nothing of it survives', async () => {
    const prisma = makePrisma({ tenantId: TENANT.id, mode: 'oauth', refreshToken: seal('old'), spreadsheetId: 'S', spreadsheetName: 'Old tab', events: ['lead.created'] });
    assert.equal((await getStatus(TENANT, { prisma })).needsReconnect, true);
    await connected(prisma);
    assert.equal(prisma.row.refreshToken, null);
    assert.equal(prisma.row.spreadsheetId, null);
    assert.equal(prisma.row.spreadsheetName, null);
  });
});

describe('syncing rows', () => {
  test('appends a row when connected, enabled and subscribed, and records it on the activity list', async () => {
    const rows = [];
    const prisma = makePrisma();
    const { app } = await connected(prisma, { rows });
    const env = { event: 'lead.created', createdAt: '2026-12-22T10:00:00.000Z', data: { email: 'ana@x.com', name: 'Ana', summary: 'Pricing', sessionId: 's1', botType: 'sales' } };
    const r = await syncEvent(TENANT.id, env, { prisma, fetchImpl: app.fetchImpl });
    assert.deepEqual(r, { appended: true });
    assert.deepEqual(rows[0].values, eventToRow(env));
    assert.equal(rows[0].sheetName, 'KGT Orb');
    assert.deepEqual(rows[0].headers, appsScript.HEADERS);
    assert.equal(prisma.events.at(-1).action, 'row.sent');
    assert.equal(prisma.row.lastStatus, 'success');
  });

  test('skips: not connected, turned off, an old KGT-app row, an event not chosen', async () => {
    const fetchImpl = async () => { throw new Error('no call'); };
    assert.deepEqual(await syncEvent(TENANT.id, { event: 'lead.created' }, { prisma: makePrisma(), fetchImpl }), { skipped: 'not-enabled' });
    const prisma = makePrisma();
    await connected(prisma);
    await saveSettings(TENANT, { enabled: false }, { prisma });
    assert.deepEqual(await syncEvent(TENANT.id, { event: 'lead.created' }, { prisma, fetchImpl }), { skipped: 'not-enabled' });
    await saveSettings(TENANT, { enabled: true }, { prisma });
    assert.deepEqual(await syncEvent(TENANT.id, { event: 'ticket.created' }, { prisma, fetchImpl }), { skipped: 'event-not-subscribed' });
    const legacy = makePrisma({ tenantId: TENANT.id, mode: 'oauth', refreshToken: seal('x'), enabled: true, events: ['lead.created'] });
    assert.deepEqual(await syncEvent(TENANT.id, { event: 'lead.created' }, { prisma: legacy, fetchImpl }), { skipped: 'needs_reconnect' });
  });

  test('never throws on a failed append; a key problem marks the connection', async () => {
    const prisma = makePrisma();
    await connected(prisma);
    const r = await syncEvent(TENANT.id, { event: 'lead.created', data: {} }, { prisma, fetchImpl: webApp('rotated').fetchImpl });
    assert.equal(r.appended, false);
    assert.equal(prisma.row.lastError.code, 'secret_mismatch');
    assert.equal((await getStatus(TENANT, { prisma })).status, 'needs_attention');
    assert.equal(prisma.events.at(-1).status, 'failed');
  });

  test('a test row works whether sync is on or off, and needs a connection', async () => {
    const rows = [];
    const prisma = makePrisma();
    const { secret } = await connected(prisma);
    await saveSettings(TENANT, { enabled: false }, { prisma });
    const out = await sendTestRow(TENANT, { prisma, fetchImpl: webApp(secret, { rows }).fetchImpl });
    assert.equal(out.appended, true);
    assert.equal(rows[0].values[1], 'test');
    assert.equal(prisma.events.at(-1).action, 'test_row.sent');
    await assert.rejects(sendTestRow(TENANT, { prisma: makePrisma() }), (e) => e instanceof SheetsSyncError && e.code === 'not_connected');
  });
});

describe('settings and disconnect', () => {
  test('saveSettings: tab, events and on/off, with codes for what is refused', async () => {
    const prisma = makePrisma();
    await assert.rejects(saveSettings(TENANT, { enabled: true }, { prisma }), (e) => e.code === 'not_connected');
    await connected(prisma);
    const s = await saveSettings(TENANT, { tabName: '  Leads ', events: ['lead.created', 'ticket.created'] }, { prisma });
    assert.equal(s.tabName, 'Leads');
    assert.deepEqual(s.events, ['lead.created', 'ticket.created']);
    await assert.rejects(saveSettings(TENANT, { events: ['nope'] }, { prisma }), (e) => e.code === 'invalid_events');
    await assert.rejects(saveSettings(TENANT, {}, { prisma }), (e) => e.code === 'nothing_to_update');
    const legacy = makePrisma({ tenantId: TENANT.id, mode: 'oauth', refreshToken: seal('x') });
    await assert.rejects(saveSettings(TENANT, { enabled: true }, { prisma: legacy }), (e) => e.code === 'needs_reconnect');
  });

  test('disconnect forgets the URL and secret, keeps the chosen events, and says how to archive the script', async () => {
    const prisma = makePrisma();
    await connected(prisma);
    await saveSettings(TENANT, { events: ['ticket.created'] }, { prisma });
    const out = await disconnect(TENANT, { prisma });
    assert.equal(prisma.row.webAppUrl, null);
    assert.equal(prisma.row.sharedSecret, null);
    assert.deepEqual(prisma.row.events, ['ticket.created']);
    assert.equal(out.status, 'not_connected');
    assert.match(out.note, /Archive/);
    assert.equal((await disconnect(TENANT, { prisma: makePrisma() })).note, null);
  });
});
