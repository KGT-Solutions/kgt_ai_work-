// The Leads / Tickets separation rule (services/recordStream.js) and its
// enforcement at the two creation chokepoints: fileSupportTicket
// (engine/ticketing.js) and captureLead (services/leads.js). No database:
// Prisma calls are stubbed and counted.
const { describe, test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const prisma = require('../../src/lib/prisma');
const {
  streamFor, canCreateLead, canFileTicket, SUPPORT_TICKET_KINDS, LEADS_BOT_TYPE, TICKETS_BOT_TYPE
} = require('../../src/services/recordStream');
const { fileSupportTicket } = require('../../src/engine/ticketing');
const { captureLead } = require('../../src/services/leads');

describe('recordStream: the rule', () => {
  test('sales → leads, support → tickets, anything else → nothing', () => {
    assert.equal(streamFor('sales'), 'leads');
    assert.equal(streamFor('support'), 'tickets');
    assert.equal(streamFor('other'), null);
    assert.equal(streamFor(undefined), null);
  });

  test('only the sales bot creates leads', () => {
    assert.equal(canCreateLead('sales'), true);
    assert.equal(canCreateLead('support'), false);
    assert.equal(canCreateLead(null), false);
  });

  test('only the support bot files tickets, and only follow-up kinds', () => {
    for (const kind of ['human_request', 'demo_request', 'contact_request', 'support_form']) {
      assert.equal(canFileTicket('support', kind), true, `support ${kind}`);
      assert.equal(canFileTicket('sales', kind), false, `sales ${kind}`);
    }
    // Knowledge-gap kinds live in Improvements for both bots, never as tickets.
    for (const kind of ['unanswered', 'outage', 'budget']) {
      assert.equal(canFileTicket('support', kind), false, `support ${kind}`);
      assert.equal(canFileTicket('sales', kind), false, `sales ${kind}`);
    }
    assert.equal(canFileTicket(undefined, 'human_request'), false);
  });

  test('the read scopes match the rule', () => {
    assert.equal(LEADS_BOT_TYPE, 'sales');
    assert.equal(TICKETS_BOT_TYPE, 'support');
    assert.deepEqual([...SUPPORT_TICKET_KINDS].sort(), ['contact_request', 'demo_request', 'human_request', 'support_form']);
  });
});

describe('fileSupportTicket: files only into the Tickets stream', () => {
  let created;
  beforeEach(() => {
    created = [];
    prisma.supportTicket.create = async ({ data }) => { created.push(data); return { id: `t${created.length}`, ...data }; };
  });
  const ctx = { tenantId: 'tenant-1', sessionId: 's1', sandbox: false, recentTurns: [] };

  test('a sales handoff files no ticket, whatever the kind', async () => {
    for (const kind of ['unanswered', 'human_request', 'demo_request', 'contact_request', 'outage', 'budget']) {
      // eslint-disable-next-line no-await-in-loop
      assert.equal(await fileSupportTicket({ profile: { botType: 'sales' }, query: 'q', ctx, kind }), null, kind);
    }
    assert.equal(created.length, 0);
  });

  test('a support miss (unanswered / outage / budget) files no ticket', async () => {
    for (const kind of ['unanswered', 'outage', 'budget']) {
      // eslint-disable-next-line no-await-in-loop
      assert.equal(await fileSupportTicket({ profile: { botType: 'support' }, query: 'q', confidence: 0.1, ctx, kind }), null, kind);
    }
    // The default kind is 'unanswered': also filed nowhere.
    assert.equal(await fileSupportTicket({ profile: { botType: 'support' }, query: 'q', ctx }), null);
    assert.equal(created.length, 0);
  });

  test('support follow-ups are filed, as support tickets', async () => {
    for (const kind of ['human_request', 'demo_request', 'contact_request', 'support_form']) {
      // eslint-disable-next-line no-await-in-loop
      const t = await fileSupportTicket({ profile: { botType: 'support' }, query: 'q', ctx, kind, contactEmail: 'a@b.co' });
      assert.ok(t && t.id, kind);
    }
    assert.equal(created.length, 4);
    assert.ok(created.every((d) => d.botType === 'support'));
  });

  test('contactNotified marks the ticket so the chat path never re-notifies it', async () => {
    await fileSupportTicket({ profile: { botType: 'support' }, query: 'q', ctx, kind: 'support_form', contactNotified: true });
    await fileSupportTicket({ profile: { botType: 'support' }, query: 'q', ctx, kind: 'human_request' });
    assert.ok(created[0].contactNotifiedAt instanceof Date);
    assert.equal(created[1].contactNotifiedAt, null);
  });
});

describe('captureLead: creates only sales leads', () => {
  let leadWrites;
  beforeEach(() => {
    leadWrites = 0;
    prisma.lead.findFirst = async () => { leadWrites++; return null; };
    prisma.lead.create = async () => { leadWrites++; return { id: 'l1' }; };
  });

  test('a support lead is refused without touching the database', async () => {
    const r = await captureLead({ tenant: { id: 'tenant-1', slug: 'acme' }, botType: 'support', sessionId: 's1', email: 'a@b.co' });
    assert.equal(r, null);
    assert.equal(leadWrites, 0);
  });
});
