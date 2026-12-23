const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// The "new support ticket" team alert (teamAlerts.notifyTicketFiled): one
// visitor resubmitting the "Raise a ticket" form must not flood the team's
// inbox, nor use up the tenant's hourly alert cap that real lead and handoff
// alerts share. The mailer is stubbed before teamAlerts is required.
const mailer = require('../../src/services/mailer');
let sent;
mailer.sendMail = async (msg) => { sent.push(msg); return { sent: true, via: 'test' }; };

const prisma = require('../../src/lib/prisma');
const { resetStore } = require('../../src/lib/sharedStore');
const { notifyTicketFiled, notifyLeadCaptured, resetAlertThrottle } = require('../../src/services/teamAlerts');

const TENANT = { id: 't-flood', slug: 'acme', name: 'Acme', signupEmail: 'team@acme.test' };
const ticket = (i, over = {}) => ({ id: `t${i}`, query: 'Billing help', botType: 'support', sessionId: null, contactEmail: 'ana@x.com', ...over });

let origFindMany;
beforeEach(async () => {
  sent = [];
  resetStore();
  await resetAlertThrottle();
  process.env.ALERT_TENANT_MAX_PER_HOUR = '3';
  prisma.tenantEmailSettings = { findUnique: async () => null };
  prisma.tenantSmtpConfig = { findUnique: async () => null }; // no company mailbox (services/teamAlerts.js)
  origFindMany = prisma.chatMessage.findMany;
  prisma.chatMessage.findMany = async () => [];
});
afterEach(() => {
  prisma.chatMessage.findMany = origFindMany;
  delete process.env.ALERT_TENANT_MAX_PER_HOUR;
});

describe('ticket alert: one per visitor per cooldown', () => {
  test('the same visitor submitting 10 times sends ONE alert; the others are skipped, not counted against the cap', async () => {
    const results = [];
    for (let i = 0; i < 10; i++) results.push(await notifyTicketFiled({ tenant: TENANT, ticket: ticket(i), botType: 'support' }));
    assert.equal(sent.length, 1);
    assert.equal(results.filter((r) => r.reason === 'visitor-cooldown').length, 9);
  });

  test('the email is matched in any letter case', async () => {
    await notifyTicketFiled({ tenant: TENANT, ticket: ticket(1), botType: 'support' });
    await notifyTicketFiled({ tenant: TENANT, ticket: ticket(2, { contactEmail: 'ANA@X.COM' }), botType: 'support' });
    assert.equal(sent.length, 1);
  });

  test('after a flood, a real lead alert still goes out (the cap was not used up)', async () => {
    for (let i = 0; i < 10; i++) await notifyTicketFiled({ tenant: TENANT, ticket: ticket(i), botType: 'support' });
    const lead = await notifyLeadCaptured({ tenant: TENANT, lead: { id: 'l1', botType: 'sales', email: 'bob@y.com', sessionId: null } });
    assert.equal(lead.sent, true);
    assert.equal(sent.length, 2);
  });

  test('different visitors are each alerted', async () => {
    await notifyTicketFiled({ tenant: TENANT, ticket: ticket(1), botType: 'support' });
    await notifyTicketFiled({ tenant: TENANT, ticket: ticket(2, { contactEmail: 'cara@z.com' }), botType: 'support' });
    assert.equal(sent.length, 2);
  });
});
