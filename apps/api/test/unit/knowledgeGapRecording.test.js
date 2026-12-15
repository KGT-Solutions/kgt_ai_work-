const { test, describe, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');

// How runTenantChat records the two kinds of knowledge gap the confidence %
// can't see (services/tenantChat.js):
//   - a partial answer (MISSING_INFO): answered for the visitor, stored with
//     missReason 'partial' and what was missing, so Improvements lists it;
//   - an on-topic question the documents don't answer: NOT swapped for a
//     product pitch just because it names a product (seen live: "is your whey
//     protein safe during pregnancy?" got "Here are some great options…").
// Dependencies are mocked before the service is required (it destructures them).

const chatEngine = require('../../src/engine/chatEngine');
const engineMock = mock.method(chatEngine, 'getEngineAnswer', async () => ({ answer: 'x', answered: true }));
const catalogIngest = require('../../src/services/catalogIngest');
const WHEY = { id: 'p1', name: 'Raw Whey Protein', price: 1999 };
const catalogMock = mock.method(catalogIngest, 'matchCatalogProducts', async () => [WHEY]);
const tenantProfile = require('../../src/domains/tenantProfile');
mock.method(tenantProfile, 'createTenantSupportProfile', () => ({ botType: 'support' }));
mock.method(tenantProfile, 'createTenantSalesProfile', () => ({ botType: 'sales' }));
const leads = require('../../src/services/leads');
mock.method(leads, 'trackLeadActivity', async () => null);
const chatSessionsSvc = require('../../src/services/chatSessions');
mock.method(chatSessionsSvc, 'recordTurn', async () => null);
const teamAlerts = require('../../src/services/teamAlerts');
mock.method(teamAlerts, 'notifyIfNeedsAttention', async () => ({ sent: false }));

const prisma = require('../../src/lib/prisma');
const { runTenantChat } = require('../../src/services/tenantChat');

const TENANT = { id: 'tenant-gap', name: 'Acme', slug: 'acme', industryLabel: 'Retail' };
const BRIDGE = 'I can’t confirm that from our information. Would you like our team to follow up?';

describe('runTenantChat: knowledge gaps', () => {
  let written;
  beforeEach(() => {
    written = [];
    prisma.chatSession.findFirst = async () => null;
    prisma.chatSession.create = async ({ data }) => ({ id: 'session-1', ...data });
    prisma.chatMessage.findMany = async () => [];
    prisma.chatMessage.createMany = async ({ data }) => { written.push(...data); return { count: data.length }; };
    prisma.tenantFaq.findUnique = async () => null;
    catalogMock.mock.resetCalls();
  });
  const assistantRow = () => written.find((m) => m.role === 'assistant');

  test('a partial answer is shown to the visitor and stored as a "partial" gap with what was missing', async () => {
    engineMock.mock.mockImplementationOnce(async () => ({
      answer: 'Our whey is third-party lab tested.', answered: true, confidence: 0.74,
      missingInfo: 'halal certification', sources: [{ documentId: 'd1', origin: 'file' }]
    }));
    const res = await runTenantChat({ tenant: TENANT, body: { botType: 'sales', query: 'Are you halal certified?' }, sandbox: false });
    assert.equal(res.answer, 'Our whey is third-party lab tested.');
    assert.equal('missingInfo' in res, false, 'never sent to a visitor');
    assert.deepEqual(res.products, [], 'no product cards under "I can\'t confirm that"');
    const row = assistantRow();
    assert.equal(row.answered, true);
    assert.equal(row.missReason, 'partial');
    assert.equal(row.missingInfo, 'halal certification');
  });

  test('a partial answer to a product question keeps its cards', async () => {
    engineMock.mock.mockImplementationOnce(async () => ({ answer: 'Raw Whey is ₹1,999.', answered: true, confidence: 0.8, missingInfo: 'bulk pricing' }));
    const res = await runTenantChat({ tenant: TENANT, body: { botType: 'sales', query: 'Do you have Raw Whey in bulk?' }, sandbox: false });
    assert.deepEqual(res.products, [WHEY]);
    assert.equal(assistantRow().missReason, 'partial');
  });

  test('a full answer stores no gap', async () => {
    engineMock.mock.mockImplementationOnce(async () => ({ answer: 'We ship across India.', answered: true, confidence: 0.8 }));
    await runTenantChat({ tenant: TENANT, body: { botType: 'support', query: 'Where do you ship?' }, sandbox: false });
    assert.equal(assistantRow().missReason, null);
    assert.equal('missingInfo' in assistantRow(), false);
  });

  test('the dashboard test chat sees the missing part (to check its bot), the widget never does', async () => {
    engineMock.mock.mockImplementationOnce(async () => ({ answer: 'Lab tested.', answered: true, confidence: 0.7, missingInfo: 'halal certification' }));
    const res = await runTenantChat({ tenant: TENANT, body: { botType: 'sales', query: 'Halal?' }, sandbox: true });
    assert.equal(res.missingInfo, 'halal certification');
  });

  test('an on-topic question the documents do not answer keeps its follow-up reply: no product pitch, recorded as a miss', async () => {
    engineMock.mock.mockImplementationOnce(async () => ({ answer: BRIDGE, answered: false, missReason: 'no_answer', confidence: 0.66 }));
    const res = await runTenantChat({ tenant: TENANT, body: { botType: 'sales', query: 'Is your whey protein safe to take during pregnancy?' }, sandbox: false });
    assert.equal(res.answer, BRIDGE);
    assert.deepEqual(res.products, []);
    const row = assistantRow();
    assert.equal(row.answered, false);
    assert.equal(row.missReason, 'no_answer');
  });

  test('a visitor asking whether a product exists still gets the catalog cards', async () => {
    engineMock.mock.mockImplementationOnce(async () => ({ answer: BRIDGE, answered: false, missReason: 'no_answer', confidence: 0.5 }));
    const res = await runTenantChat({ tenant: TENANT, body: { botType: 'sales', query: 'Do you have Raw Whey Protein?' }, sandbox: false });
    assert.deepEqual(res.products, [WHEY]);
    assert.notEqual(res.answer, BRIDGE); // the catalog lead-in, as before
    assert.equal(assistantRow().answered, true);
  });

  test('an off-topic dismissal of a product query is still corrected to the catalog (unchanged)', async () => {
    engineMock.mock.mockImplementationOnce(async () => ({ answer: 'I can only help with Acme.', answered: false, missReason: 'off_topic', offTopic: true, confidence: 0.1 }));
    const res = await runTenantChat({ tenant: TENANT, body: { botType: 'sales', query: 'Pranaa' }, sandbox: false });
    assert.deepEqual(res.products, [WHEY]);
  });
});
