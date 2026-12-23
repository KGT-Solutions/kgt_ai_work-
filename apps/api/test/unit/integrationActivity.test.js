const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const activity = require('../../src/services/integrationActivity');

// services/integrationActivity.js: the company's integration activity, merged
// from three tables, newest first, paged with a cursor that never skips or
// repeats an item, even when many share one timestamp. In-memory tables.

const at = (s) => new Date(Date.UTC(2026, 11, 22, 10, 0, s));

function table(rows) {
  return {
    findMany: async ({ where, orderBy, take }) => {
      let list = rows.filter((r) => r.tenantId === where.tenantId
        && (!where.integration || r.integration === where.integration)
        && (!where.provider || r.provider === where.provider));
      const c = where.createdAt;
      if (c?.lt) list = list.filter((r) => r.createdAt < c.lt);
      if (c?.lte) list = list.filter((r) => r.createdAt <= c.lte);
      assert.ok(Array.isArray(orderBy));
      list.sort((a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      return list.slice(0, take);
    }
  };
}

function prismaWith({ events = [], crm = [], desk = [] }) {
  return { integrationEvent: table(events), cRMSyncLog: table(crm), helpdeskSyncLog: table(desk) };
}

// 3 sources; 7 items share second 5, the rest are spread out.
const EVENTS = [
  ...Array.from({ length: 4 }, (_, i) => ({ id: `ev${i}`, tenantId: 't', integration: 'google_sheets', action: 'row.sent', status: 'success', message: 'Added', actorType: 'system', createdAt: at(5) })),
  { id: 'ev9', tenantId: 't', integration: 'hubspot', action: 'connected', status: 'success', message: 'Connected', actorType: 'company', actorEmail: 'a@b.c', createdAt: at(9) },
  { id: 'evx', tenantId: 'other', integration: 'hubspot', action: 'connected', status: 'success', createdAt: at(8) }
];
const CRM = [
  ...Array.from({ length: 3 }, (_, i) => ({ id: `c${i}`, tenantId: 't', provider: 'ZOHO', operation: 'lead.upsert', status: 'SUCCESS', leadId: `L${i}`, createdAt: at(5) })),
  { id: 'c7', tenantId: 't', provider: 'HUBSPOT', operation: 'lead.upsert', status: 'FAILED', error: { message: 'Bearer abc.def rejected' }, createdAt: at(7) }
];
const DESK = [
  { id: 'h1', tenantId: 't', provider: 'freshdesk', operation: null, status: 'SUCCESS', ticketId: 'T1', createdAt: at(3) },
  { id: 'h2', tenantId: 't', provider: 'zoho_desk', operation: null, status: 'PENDING', ticketId: 'T2', createdAt: at(1) }
];

async function allPages(opts, prisma) {
  const seen = [];
  let cursor = null;
  for (let page = 0; page < 20; page++) {
    // eslint-disable-next-line no-await-in-loop
    const r = await activity.listActivity('t', { ...opts, cursor }, { prisma });
    seen.push(...r.items.map((i) => i.id));
    if (!r.nextCursor) return seen;
    cursor = r.nextCursor;
  }
  throw new Error('did not finish');
}

describe('listActivity', () => {
  test('merges the three sources newest first, for this company only, with plain labels', async () => {
    const r = await activity.listActivity('t', {}, { prisma: prismaWith({ events: EVENTS, crm: CRM, desk: DESK }) });
    assert.equal(r.items.length, 11);
    assert.equal(r.items[0].id, 'e_ev9');
    assert.equal(r.items[0].by, 'a@b.c');
    assert.equal(r.items[0].kind, 'connection');
    assert.ok(!r.items.some((i) => i.id === 'e_evx'));
    const failed = r.items.find((i) => i.id === 'c_c7');
    assert.equal(failed.integration, 'hubspot');
    assert.equal(failed.status, 'failed');
    assert.ok(!failed.message.includes('abc.def'), 'tokens are scrubbed on the way out');
    assert.equal(r.items.find((i) => i.id === 'h_h2').status, 'pending');
    assert.equal(r.nextCursor, null);
  });

  test('paging with the cursor returns every item exactly once, across a 7-way tie, at any page size', async () => {
    const prisma = prismaWith({ events: EVENTS, crm: CRM, desk: DESK });
    const everything = (await activity.listActivity('t', { limit: 200 }, { prisma })).items.map((i) => i.id);
    for (const limit of [1, 2, 3, 5, 6, 7]) {
      // eslint-disable-next-line no-await-in-loop
      const paged = await allPages({ limit }, prisma);
      assert.deepEqual(paged, everything, `limit ${limit}`);
    }
  });

  test('a filter keeps to one integration and pages the same way', async () => {
    const prisma = prismaWith({ events: EVENTS, crm: CRM, desk: DESK });
    const ids = await allPages({ integration: 'zoho_crm', limit: 2 }, prisma);
    assert.deepEqual(ids.sort(), ['c_c0', 'c_c1', 'c_c2']);
    assert.deepEqual(await allPages({ integration: 'google_sheets', limit: 3 }, prisma), ['e_ev3', 'e_ev2', 'e_ev1', 'e_ev0']);
  });

  test('the older ?before= still works; a cursor that is not ours is recognised', async () => {
    const prisma = prismaWith({ events: EVENTS, crm: CRM, desk: DESK });
    const r = await activity.listActivity('t', { before: at(5).toISOString() }, { prisma });
    assert.deepEqual(r.items.map((i) => i.id), ['h_h1', 'h_h2']);
    assert.equal(activity.isCursor('garbage'), false);
    const first = await activity.listActivity('t', { limit: 1 }, { prisma });
    assert.equal(activity.isCursor(first.nextCursor), true);
  });

  test('a source that is unavailable does not break the list', async () => {
    const prisma = { ...prismaWith({ events: EVENTS }), cRMSyncLog: { findMany: async () => { throw new Error('down'); } } };
    const r = await activity.listActivity('t', {}, { prisma });
    assert.ok(r.items.length > 0);
  });
});

describe('recordEvent', () => {
  test('stores plain words with keys scrubbed; an unknown integration is ignored; never throws', async () => {
    const rows = [];
    const prisma = { integrationEvent: { create: async ({ data }) => { rows.push(data); } } };
    await activity.recordEvent({ tenantId: 't', integration: 'hubspot', action: 'connected', message: 'used pat-na1-0123456789abcdef0123', actor: { type: 'company', email: 'a@b.c' } }, { prisma });
    await activity.recordEvent({ tenantId: 't', integration: 'salesforce', action: 'connected' }, { prisma });
    await activity.recordEvent({ tenantId: 't', integration: 'hubspot', action: 'x' }, { prisma: { integrationEvent: { create: async () => { throw new Error('db'); } } } });
    assert.equal(rows.length, 1);
    assert.ok(!rows[0].message.includes('pat-na1'));
    assert.equal(rows[0].actorType, 'company');
  });
});
