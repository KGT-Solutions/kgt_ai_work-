const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const prisma = require('../../src/lib/prisma');
const { conversationCounts, COUNTED_CONVERSATION } = require('../../src/services/conversationStats');

describe('conversationCounts: one definition for every conversation count', () => {
  const original = prisma.chatSession.groupBy;
  afterEach(() => { prisma.chatSession.groupBy = original; });

  test('splits sales / support / other per tenant, and they always add up to total', async () => {
    let seenArgs;
    prisma.chatSession.groupBy = async (args) => {
      seenArgs = args;
      return [
        { tenantId: 't1', botType: 'sales', _count: { _all: 4 } },
        { tenantId: 't1', botType: 'support', _count: { _all: 12 } },
        { tenantId: 't1', botType: null, _count: { _all: 3 } }, // legacy, untagged
        { tenantId: 't2', botType: 'support', _count: { _all: 1 } }
      ];
    };
    const countsFor = await conversationCounts(['t1', 't2', 't3']);
    assert.deepEqual(countsFor('t1'), { sales: 4, support: 12, other: 3, total: 19 });
    assert.deepEqual(countsFor('t2'), { sales: 0, support: 1, other: 0, total: 1 });
    assert.deepEqual(countsFor('t3'), { sales: 0, support: 0, other: 0, total: 0 });
    for (const id of ['t1', 't2', 't3']) {
      const c = countsFor(id);
      assert.equal(c.sales + c.support + c.other, c.total);
    }
    // Empty conversations (a turn that never completed) are excluded, same as the list.
    assert.deepEqual(seenArgs.where.messageCount, { gt: 0 });
    assert.deepEqual(COUNTED_CONVERSATION, { messageCount: { gt: 0 } });
    assert.deepEqual(seenArgs.by, ['tenantId', 'botType']);
  });

  test('no tenants: no query, all zeros', async () => {
    prisma.chatSession.groupBy = async () => { throw new Error('should not query'); };
    const countsFor = await conversationCounts([]);
    assert.deepEqual(countsFor('x'), { sales: 0, support: 0, other: 0, total: 0 });
  });
});
