const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { skipReason, loadStack, createTenant, dropTenants } = require('../support/realStack');

// The 30-day chat retention against a REAL database (services/retention.js).
//
// Why this layer: the purge's WHERE clause once named ChatSession.createdAt,
// a column that table does not have (it is startedAt). A mocked Prisma accepts
// any field name, so the unit tests passed while every real purge, from the
// dashboard and from the daily sweep, threw a validation error and no chat log
// was ever deleted. Only Prisma against the real schema catches that.

const DAY = 24 * 60 * 60 * 1000;

describe('chat retention purge (real PostgreSQL)', { skip: skipReason }, () => {
  let prisma, retention, tenant, other;
  const ids = {};

  before(async () => {
    prisma = loadStack().prisma;
    retention = require('../../src/services/retention');
    tenant = await createTenant(prisma, { name: 'RetainCo' });
    other = await createTenant(prisma, { name: 'OtherCo' });
    const t = tenant.tenant.id;
    const old = new Date(Date.now() - 40 * DAY);
    const recent = new Date(Date.now() - 2 * DAY);
    const mk = (data) => prisma.chatSession.create({ data: { tenantId: t, botType: 'support', ...data } });
    ids.oldActive = (await mk({ startedAt: old, lastMessageAt: old, messageCount: 2 })).id;
    ids.oldSilent = (await mk({ startedAt: old, lastMessageAt: null })).id; // opened, never used
    ids.recentActive = (await mk({ startedAt: old, lastMessageAt: recent, messageCount: 2 })).id; // old start, still talking
    ids.recentSilent = (await mk({ startedAt: recent, lastMessageAt: null })).id;
    await prisma.chatMessage.create({ data: { sessionId: ids.oldActive, role: 'user', content: 'old question', botType: 'support' } });
    ids.otherOld = (await prisma.chatSession.create({ data: { tenantId: other.tenant.id, botType: 'sales', startedAt: old, lastMessageAt: old } })).id;
    ids.oldLead = (await prisma.lead.create({
      data: { tenantId: t, email: 'old@example.test', botType: 'sales', createdAt: old, fullTranscript: [{ role: 'user', content: 'hi' }] }
    })).id;
  });

  after(async () => {
    await dropTenants(prisma, [tenant, other]);
  });

  test('a dry run counts what is past the window and deletes nothing', async () => {
    const r = await retention.purgeTenant(tenant.tenant.id, { dryRun: true });
    assert.deepEqual([r.purged, r.eligible, r.deleted, r.leadsEligible], [false, 2, 0, 1]);
    assert.equal(await prisma.chatSession.count({ where: { tenantId: tenant.tenant.id } }), 4);
  });

  test('the purge deletes old conversations (and their messages) and redacts old lead transcripts', async () => {
    const r = await retention.purgeTenant(tenant.tenant.id);
    assert.deepEqual([r.purged, r.deleted, r.leadsRedacted], [true, 2, 1]);
    const left = (await prisma.chatSession.findMany({ where: { tenantId: tenant.tenant.id }, select: { id: true } })).map((s) => s.id).sort();
    assert.deepEqual(left, [ids.recentActive, ids.recentSilent].sort());
    assert.equal(await prisma.chatMessage.count({ where: { sessionId: ids.oldActive } }), 0);
    const lead = await prisma.lead.findUnique({ where: { id: ids.oldLead } });
    assert.deepEqual(lead.fullTranscript, []);
    assert.equal(lead.email, 'old@example.test', 'the contact itself is kept');
  });

  test('a purge never touches another company', async () => {
    assert.ok(await prisma.chatSession.findUnique({ where: { id: ids.otherOld } }));
  });

  test('the daily sweep runs over every company without throwing', async () => {
    // Scoped to this file's two companies: other suites share the test database
    // in parallel, and a real all-tenant sweep could delete their dated rows.
    const mine = [{ id: tenant.tenant.id }, { id: other.tenant.id }];
    const scoped = new Proxy(prisma, { get: (t, k) => (k === 'tenant' ? { findMany: async () => mine } : t[k]) });
    const r = await retention.runRetentionSweep({ prisma: scoped });
    assert.equal(r.tenants, 2);
    assert.equal(r.deleted, 1, 'only the other company\'s old conversation was left to purge');
    assert.equal(await prisma.chatSession.findUnique({ where: { id: ids.otherOld } }), null);
  });
});
