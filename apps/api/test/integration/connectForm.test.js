const { test, describe, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');

// The in-chat connect form (services/connectForm.js): "Book consultancy" on the
// sales bot → a Lead, "Raise a ticket" on the support bot → a SupportTicket.
// Prisma is an in-memory store; the mailer, team alert and CRM mirror are
// mocks. Mocks go in before connectForm.js is required: it destructures them.

process.env.LEAD_MAIL_RETRY_DELAYS_MS = '0,0';
process.env.LEAD_CONFIRMATION_COOLDOWN_HOURS = '24';
const mailer = require('../../src/services/mailer');
const sendMailMock = mock.method(mailer, 'sendMail', async () => ({ sent: true, via: 'dev-log' }));
const llmClient = require('../../src/engine/llmClient');
mock.method(llmClient, 'isLlmConfigured', () => false); // no lead summaries here
const teamAlerts = require('../../src/services/teamAlerts');
const alertMock = mock.method(teamAlerts, 'notifyTicketFiled', () => {});
mock.method(teamAlerts, 'notifyLeadCaptured', async () => ({ sent: false }));
const crmContact = require('../../src/services/crm/crmContact');
const crmMock = mock.method(crmContact, 'syncTicketToCrm', async () => ({ skipped: 'test' }));

const prisma = require('../../src/lib/prisma');
const { resetStore } = require('../../src/lib/sharedStore');
const { submitConnectForm, parseForm, ConnectFormError } = require('../../src/services/connectForm');

const TENANT = { id: 'tenant-f', slug: 'acme', name: 'Acme', industryLabel: 'Software' };
const OTHER_TENANT_SESSION = 'sess-other';

let leads, tickets, sessions, messages;

const matches = (row, where = {}) => Object.entries(where).every(([k, v]) => {
  if (k === 'session') return true;
  if (v === null) return row[k] == null;
  if (v && typeof v === 'object' && 'gte' in v) return row[k] != null && row[k] >= v.gte;
  if (v && typeof v === 'object' && 'not' in v) return row[k] !== v.not;
  return row[k] === v;
});

// Background mail sends: let the fire-and-forget promises settle.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const confirmationsTo = (email) => sendMailMock.mock.calls.filter((c) => c.arguments[0].to === email).length;

beforeEach(() => {
  leads = []; tickets = []; messages = [];
  sessions = [
    { id: 'sess-support', tenantId: TENANT.id, botType: 'support' },
    { id: 'sess-support-2', tenantId: TENANT.id, botType: 'support' },
    { id: 'sess-sales', tenantId: TENANT.id, botType: 'sales' },
    { id: 'sess-silent', tenantId: TENANT.id, botType: 'support' }, // opened, visitor never typed
    { id: OTHER_TENANT_SESSION, tenantId: 'tenant-x', botType: 'support' }
  ];
  messages = [
    { sessionId: 'sess-support', role: 'user', content: 'My invoice is wrong', createdAt: new Date(1) },
    { sessionId: 'sess-support', role: 'assistant', content: 'Let me get someone for you.', answered: false, createdAt: new Date(2) },
    { sessionId: OTHER_TENANT_SESSION, role: 'user', content: 'SECRET from another company', createdAt: new Date(3) },
    { sessionId: 'sess-support-2', role: 'user', content: 'Another question', createdAt: new Date(4) },
    { sessionId: 'sess-sales', role: 'user', content: 'What does the Pro plan cost?', createdAt: new Date(5) },
    { sessionId: 'sess-silent', role: 'assistant', content: 'Hi! How can I help?', answered: false, createdAt: new Date(6) }
  ];
  resetStore(); // the per-tenant daily confirmation budget
  sendMailMock.mock.resetCalls();
  alertMock.mock.resetCalls();
  crmMock.mock.resetCalls();

  prisma.chatSession.findFirst = async ({ where }) => sessions.find((s) => s.id === where.id && s.tenantId === where.tenantId) || null;
  prisma.chatMessage.findMany = async ({ where, take }) => {
    const rows = messages.filter((m) => m.sessionId === where.sessionId && (!where.role || m.role === where.role) &&
      (where.answered === undefined || !!m.answered === where.answered));
    return [...rows].sort((a, b) => b.createdAt - a.createdAt).slice(0, take);
  };
  prisma.supportTicket.create = async ({ data }) => {
    // Model the partial unique index (migration 20261209090000): a
    // source='support_form' ticket is unique per (tenantId, contactEmail,
    // sessionId). Only a NON-NULL sessionId collides (NULLs are distinct — the
    // sessionless case is deduped by a time window in engine/ticketing.js, not
    // the index), so a double-click on a conversation fails with P2002.
    if (data.source === 'support_form' && data.sessionId != null && tickets.some((t) =>
      t.source === 'support_form' && t.tenantId === data.tenantId &&
      t.contactEmail === data.contactEmail && t.sessionId === data.sessionId)) {
      const e = new Error('Unique constraint failed'); e.code = 'P2002'; throw e;
    }
    const t = { id: `t${tickets.length + 1}`, createdAt: new Date(), ...data };
    tickets.push(t);
    return t;
  };
  prisma.supportTicket.findFirst = async ({ where }) => tickets.find((t) => matches(t, where)) || null;
  prisma.supportTicket.updateMany = async ({ where, data }) => {
    const hit = tickets.filter((t) => matches(t, where));
    for (const t of hit) Object.assign(t, data);
    return { count: hit.length };
  };
  prisma.lead.findFirst = async ({ where }) => leads.find((l) => matches(l, where)) || null;
  prisma.lead.create = async ({ data }) => {
    const lead = { id: `l${leads.length + 1}`, status: 'NEW', summaryStatus: 'pending', confirmationSentAt: null, createdAt: new Date(), ...data };
    leads.push(lead);
    return lead;
  };
  prisma.lead.update = async ({ where, data }) => Object.assign(leads.find((l) => l.id === where.id), data);
  prisma.lead.updateMany = async ({ where, data }) => {
    const hit = leads.filter((l) => matches(l, where));
    for (const l of hit) Object.assign(l, data);
    return { count: hit.length };
  };
  prisma.lead.findUnique = async ({ where }) => {
    const lead = leads.find((l) => l.id === where.id);
    return lead ? { ...lead, tenant: { name: TENANT.name, industryLabel: TENANT.industryLabel } } : null;
  };
  prisma.tenantEmailSettings = { findUnique: async () => null };
  prisma.tenantSmtpConfig = { findUnique: async () => null }; // no company mailbox (services/teamAlerts.js)
  prisma.tenantUser.findMany = async () => [];
});

const form = (over = {}) => ({ botType: 'support', email: 'Visitor@Example.com', message: 'Please help with billing', name: 'Ann', phone: '+1 555', ...over });

describe('validation', () => {
  test('email and message are required, botType must be sales or support; email is lower-cased', () => {
    assert.throws(() => parseForm(form({ email: '' })), ConnectFormError);
    assert.throws(() => parseForm(form({ email: 'not-an-email' })), /valid email/);
    assert.throws(() => parseForm(form({ message: '   ' })), /what you need/);
    assert.throws(() => parseForm(form({ botType: 'billing' })), /botType/);
    assert.equal(parseForm(form()).email, 'visitor@example.com');
  });
});

describe('Raise a ticket (support)', () => {
  test('files a support_form ticket with the chat that led to it, alerts the team and confirms once', async () => {
    const out = await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-support' }) });
    await settle();
    assert.deepEqual(out, { ok: true, kind: 'ticket', sandbox: false });
    assert.equal(tickets.length, 1);
    const t = tickets[0];
    assert.equal(t.kind, 'support_form');
    assert.equal(t.source, 'support_form');
    assert.equal(t.sessionId, 'sess-support');
    assert.equal(t.visitorName, 'Ann');
    assert.ok(t.contactNotifiedAt, 'claimed, so a later chat email will not repeat the confirmation');
    assert.deepEqual(t.transcript.map((m) => m.content), ['My invoice is wrong', 'Let me get someone for you.'], 'the chat context, oldest first');
    assert.equal(alertMock.mock.callCount(), 1);
    assert.equal(crmMock.mock.callCount(), 1);
    assert.equal(confirmationsTo('visitor@example.com'), 1);
  });

  test('a double-clicked form with no conversation is deduplicated: one ticket, one of everything', async () => {
    // Same email, no sessionId (the persistent "Talk to our team" button, or an
    // unverified session) — the NULL-sessionId case the plain index would miss.
    for (let i = 0; i < 4; i++) await submitConnectForm({ tenant: TENANT, body: form() });
    await settle();
    assert.equal(tickets.length, 1, 'the double-click window (engine/ticketing.js) collapses the resubmits onto one ticket');
    assert.equal(alertMock.mock.callCount(), 1, 'the team is alerted once');
    assert.equal(crmMock.mock.callCount(), 1, 'the CRM is pushed once');
    assert.equal(confirmationsTo('visitor@example.com'), 1, 'thanked once, even with no conversation behind it');
    await submitConnectForm({ tenant: TENANT, body: form({ email: 'someone.else@example.com' }) });
    await settle();
    assert.equal(tickets.length, 2, 'a different address is its own ticket');
  });

  test('a sessionless resubmit after the double-click window is a new ticket (a later, separate request)', async () => {
    await submitConnectForm({ tenant: TENANT, body: form() });
    await settle();
    assert.equal(tickets.length, 1);
    // The dev-DB case: the first ticket is older than the window — a genuine
    // separate request (~1.5h later), not a double click. It must NOT be adopted.
    tickets[0].createdAt = new Date(Date.now() - 3 * 60 * 1000);
    await submitConnectForm({ tenant: TENANT, body: form() });
    await settle();
    assert.equal(tickets.length, 2, 'the later submission is saved, not swallowed by the window');
  });

  test('a double-clicked form on a verified conversation is deduplicated to one ticket', async () => {
    await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-support' }) });
    await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-support' }) });
    await settle();
    assert.equal(tickets.length, 1, 'the second insert hit the unique index and adopted the first ticket');
    assert.equal(alertMock.mock.callCount(), 1);
    assert.equal(crmMock.mock.callCount(), 1);
    assert.equal(confirmationsTo('visitor@example.com'), 1);
  });

  test('the same email in two different conversations: two tickets, still one confirmation (per-address cooldown)', async () => {
    await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-support' }) });
    await settle();
    await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-support-2' }) });
    await settle();
    assert.equal(tickets.length, 2, 'different conversations are legitimately different tickets');
    assert.equal(confirmationsTo('visitor@example.com'), 1, 'the per-address cooldown still stops the second email');
  });

  test("a sessionId from another company is ignored: no foreign transcript on the ticket", async () => {
    await submitConnectForm({ tenant: TENANT, body: form({ sessionId: OTHER_TENANT_SESSION }) });
    assert.equal(tickets[0].sessionId, null);
    assert.deepEqual(tickets[0].transcript, []);
  });

  test("a sales conversation's id is not attached to a support ticket; an unknown id is dropped", async () => {
    await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-sales' }) });
    await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'does-not-exist', email: 'b@example.com' }) });
    assert.deepEqual(tickets.map((t) => t.sessionId), [null, null]);
  });

  test('a failed ticket write is reported, never shown to the visitor as submitted', async () => {
    prisma.supportTicket.create = async () => { throw new Error('db down'); };
    await assert.rejects(submitConnectForm({ tenant: TENANT, body: form() }), (err) => err instanceof ConnectFormError && err.statusCode === 500);
    assert.equal(alertMock.mock.callCount(), 0);
  });
});

describe('confirmation email abuse guards', () => {
  test('a form with no conversation is saved, the team alerted and the visitor thanked', async () => {
    const out = await submitConnectForm({ tenant: TENANT, body: form({ email: 'stranger@example.com' }) });
    await settle();
    assert.equal(out.ok, true, 'the visitor still sees "submitted"');
    assert.equal(tickets.length, 1);
    assert.equal(alertMock.mock.callCount(), 1, 'the team still hears about it');
    assert.equal(confirmationsTo('stranger@example.com'), 1);
  });

  test("the thank-you goes only from the company's own mailbox, never KGT's", async () => {
    await submitConnectForm({ tenant: TENANT, body: form({ email: 'ticket@example.com' }) });
    await submitConnectForm({ tenant: TENANT, body: form({ botType: 'sales', email: 'lead@example.com' }) });
    await settle();
    const sends = sendMailMock.mock.calls.map((c) => c.arguments[0]);
    for (const to of ['ticket@example.com', 'lead@example.com']) {
      const mail = sends.find((m) => m.to === to);
      assert.ok(mail, `${to} is thanked`);
      assert.equal(mail.tenantId, TENANT.id);
      assert.equal(mail.tenantOnly, true, 'no fallback to the platform mailbox');
    }
  });

  test("a sessionId borrowed from another company's chat is dropped, the visitor is still thanked once", async () => {
    await submitConnectForm({ tenant: TENANT, body: form({ sessionId: OTHER_TENANT_SESSION, email: 'stranger@example.com' }) });
    await settle();
    assert.equal(tickets[0].sessionId, null);
    assert.equal(confirmationsTo('stranger@example.com'), 1);
  });

  test('sales: with or without a conversation, the lead is kept and the visitor thanked; the cooldown stops a repeat', async () => {
    await submitConnectForm({ tenant: TENANT, body: form({ botType: 'sales', email: 'cold@example.com' }) });
    await submitConnectForm({ tenant: TENANT, body: form({ botType: 'sales', sessionId: 'sess-sales', email: 'warm@example.com' }) });
    await submitConnectForm({ tenant: TENANT, body: form({ botType: 'sales', email: 'cold@example.com', message: 'again' }) });
    await settle();
    assert.equal(leads.length >= 2, true);
    assert.equal(confirmationsTo('cold@example.com'), 1, 'per-address cooldown');
    assert.equal(confirmationsTo('warm@example.com'), 1);
  });

  test('rotating addresses hits the per-tenant daily cap; records and alerts are unaffected', async () => {
    process.env.VISITOR_CONFIRMATION_DAILY_MAX = '2';
    try {
      for (const email of ['a@example.com', 'b@example.com', 'c@example.com']) {
        await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-support', email }) });
      }
      await settle();
      assert.equal(tickets.length, 3);
      assert.equal(alertMock.mock.callCount(), 3);
      assert.equal(sendMailMock.mock.callCount(), 2, 'the third address is over the cap');
      assert.equal(confirmationsTo('c@example.com'), 0);
    } finally {
      delete process.env.VISITOR_CONFIRMATION_DAILY_MAX;
    }
  });

  test('VISITOR_CONFIRMATION_DAILY_MAX=0 turns the cap off', async () => {
    process.env.VISITOR_CONFIRMATION_DAILY_MAX = '0';
    try {
      for (const email of ['a@example.com', 'b@example.com', 'c@example.com']) {
        await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-support', email }) });
      }
      await settle();
      assert.equal(sendMailMock.mock.callCount(), 3);
    } finally {
      delete process.env.VISITOR_CONFIRMATION_DAILY_MAX;
    }
  });
});

describe('Book consultancy (sales)', () => {
  test('creates a consultancy_form Lead with the visitor details on a verified sales chat', async () => {
    const out = await submitConnectForm({ tenant: TENANT, body: form({ botType: 'sales', sessionId: 'sess-sales' }) });
    await settle();
    assert.deepEqual(out, { ok: true, kind: 'consultancy', sandbox: false });
    assert.equal(tickets.length, 0, 'the sales bot never files a ticket');
    assert.equal(leads.length, 1);
    const lead = leads[0];
    assert.equal(lead.botType, 'sales');
    assert.equal(lead.source, 'consultancy_form');
    assert.equal(lead.sessionId, 'sess-sales');
    assert.equal(lead.name, 'Ann');
    assert.equal(lead.message, 'Please help with billing');
  });

  test("a support conversation's id is not attached to a lead", async () => {
    await submitConnectForm({ tenant: TENANT, body: form({ botType: 'sales', sessionId: 'sess-support' }) });
    assert.equal(leads[0].sessionId, null);
  });
});

describe('dashboard test chat (sandbox)', () => {
  test('writes and sends nothing', async () => {
    const out = await submitConnectForm({ tenant: TENANT, body: form({ sessionId: 'sess-support' }), sandbox: true });
    await settle();
    assert.equal(out.sandbox, true);
    assert.equal(tickets.length + leads.length, 0);
    assert.equal(sendMailMock.mock.callCount() + alertMock.mock.callCount(), 0);
  });
});
