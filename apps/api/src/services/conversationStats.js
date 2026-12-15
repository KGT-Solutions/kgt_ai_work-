const prisma = require('../lib/prisma');

// The ONE definition of "a conversation", shared by every count the product
// shows (dashboard Usage, the Conversations agent picker, the KGT admin
// console), so the numbers always agree with each other and with the list:
//
//   a ChatSession row of this tenant with at least one recorded message.
//
// A row whose turn never completed (the engine threw after the session was
// created) has messageCount 0: it never appears in the Conversations list, so
// it must not be counted either. The dashboard's test chat (sandbox) never
// creates rows at all (services/tenantChat.js), so tests never inflate this.
//
// Split per bot: sales / support, plus `other` for legacy rows from before
// sessions recorded which bot they belong to (botType null). Keeping `other`
// explicit means sales + support + other === total, always.

const COUNTED = { messageCount: { gt: 0 } };

const emptyCounts = () => ({ sales: 0, support: 0, other: 0, total: 0 });
const bucketOf = (botType) => (botType === 'sales' || botType === 'support' ? botType : 'other');

/**
 * Conversation counts for several tenants in one grouped query.
 * @param {string[]} tenantIds
 * @returns {Promise<(tenantId: string) => { sales: number, support: number, other: number, total: number }>}
 */
async function conversationCounts(tenantIds) {
  if (!tenantIds.length) return () => emptyCounts();
  const rows = await prisma.chatSession.groupBy({
    by: ['tenantId', 'botType'],
    where: { tenantId: { in: tenantIds }, ...COUNTED },
    _count: { _all: true }
  });
  const byTenant = new Map();
  for (const r of rows) {
    const c = byTenant.get(r.tenantId) || emptyCounts();
    c[bucketOf(r.botType)] += r._count._all;
    c.total += r._count._all;
    byTenant.set(r.tenantId, c);
  }
  return (tenantId) => byTenant.get(tenantId) || emptyCounts();
}

module.exports = { conversationCounts, COUNTED_CONVERSATION: COUNTED };
