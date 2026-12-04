#!/usr/bin/env node
// One-time move of records filed before the Leads / Tickets separation
// (services/recordStream.js): sales bot → Leads, support bot → Tickets.
//
//   node scripts/backfill-record-streams.js                  dry run, every tenant
//   node scripts/backfill-record-streams.js --tenant=<slug>  dry run, one tenant
//   node scripts/backfill-record-streams.js --apply          write the changes
//
// In Docker:  docker exec kgt_ai_work-api-1 node scripts/backfill-record-streams.js
//
// What it does:
//   1. Each SUPPORT lead → a support `contact_request` ticket carrying its email,
//      name, phone, request and transcript. Skipped when that conversation
//      already has a support ticket with that email.
//   2. Each SALES ticket that has an email but no matching sales lead → a sales
//      Lead (with the conversation's AI summary when one exists).
//   3. Everything else is only counted: sales tickets without an email, and
//      support knowledge-gap tickets (unanswered / outage / budget). Their
//      misses are already in Improvements.
//
// Safety:
//   - Dry run by default; --apply is required to write.
//   - Nothing is deleted or modified: originals stay in place, and the
//     dashboard's read filters already hide them from the wrong panel.
//   - No side effects: no emails, team alerts, CRM, helpdesk or webhooks.
//   - Re-runnable: what was already moved is detected and skipped.
//   - With --apply, a JSON snapshot of every source row is written first
//     (BACKFILL_OUT_DIR, default the OS temp dir).
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const prisma = require('../src/lib/prisma');
const { SUPPORT_TICKET_KINDS } = require('../src/services/recordStream');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const ONLY = (args.find((a) => a.startsWith('--tenant=')) || '').slice('--tenant='.length) || null;
const MAX_QUERY = 2000;

// The summary's "Intent:" line, as a fallback ticket title.
function intentOf(summary) {
  const m = /^\s*Intent:\s*(.+)$/im.exec(String(summary || ''));
  return m ? m[1].trim() : '';
}

const turns = (list) => (Array.isArray(list) ? list : [])
  .filter((m) => m && typeof m.content === 'string')
  .map((m) => ({ role: m.role, content: m.content }));

async function moveSupportLeads(tenant, report, snapshot) {
  const leads = await prisma.lead.findMany({ where: { tenantId: tenant.id, botType: 'support' }, orderBy: { createdAt: 'asc' } });
  for (const lead of leads) {
    const existing = await prisma.supportTicket.findFirst({
      where: lead.sessionId
        ? { tenantId: tenant.id, botType: 'support', sessionId: lead.sessionId, contactEmail: lead.email }
        : { tenantId: tenant.id, botType: 'support', sessionId: null, contactEmail: lead.email, createdAt: lead.createdAt },
      select: { id: true }
    });
    if (existing) { report.supportLeadsAlreadyTickets++; continue; }
    report.supportLeadsToTickets++;
    snapshot.supportLeads.push(lead);
    if (!APPLY) continue;
    await prisma.supportTicket.create({
      data: {
        tenantId: tenant.id,
        query: (lead.message || intentOf(lead.chatSummary) || 'Left an email in the chat').slice(0, MAX_QUERY),
        transcript: turns(lead.fullTranscript),
        kind: 'contact_request',
        botType: 'support',
        sessionId: lead.sessionId,
        contactEmail: lead.email,
        visitorName: lead.name || null,
        contactPhone: lead.phone || null,
        source: 'chat',
        // A lead the team already marked contacted is a handled ticket.
        status: lead.status === 'CONTACTED' ? 'closed' : 'open',
        // Its confirmation and alert went out as a lead: never send them again.
        contactNotifiedAt: lead.confirmationSentAt || lead.createdAt,
        createdAt: lead.createdAt
      }
    });
  }
}

async function moveSalesTickets(tenant, report, snapshot) {
  const tickets = await prisma.supportTicket.findMany({ where: { tenantId: tenant.id, botType: 'sales' }, orderBy: { createdAt: 'asc' } });
  for (const t of tickets) {
    if (!t.contactEmail) { report.salesTicketsNoEmail++; continue; }
    const existing = await prisma.lead.findFirst({
      where: { tenantId: tenant.id, botType: 'sales', sessionId: t.sessionId, email: t.contactEmail }, select: { id: true }
    });
    if (existing) { report.salesTicketsAlreadyLeads++; continue; }
    report.salesTicketsToLeads++;
    snapshot.salesTickets.push(t);
    if (!APPLY) continue;
    const session = t.sessionId ? await prisma.chatSession.findFirst({
      where: { id: t.sessionId, tenantId: tenant.id }, select: { summary: true, summaryStatus: true }
    }) : null;
    const summary = session?.summaryStatus === 'ready' ? session.summary : null;
    try {
      await prisma.lead.create({
        data: {
          tenantId: tenant.id, botType: 'sales', sessionId: t.sessionId, email: t.contactEmail,
          name: t.visitorName || null, phone: t.contactPhone || null, message: t.query ? t.query.slice(0, MAX_QUERY) : null,
          source: 'chat', status: 'NEW',
          chatSummary: summary, summaryStatus: summary ? 'ready' : 'failed',
          fullTranscript: turns(t.transcript),
          createdAt: t.createdAt
        }
      });
    } catch (err) {
      if (err?.code !== 'P2002') throw err; // a lead appeared meanwhile: nothing to move
      report.salesTicketsToLeads--; report.salesTicketsAlreadyLeads++;
    }
  }
}

async function countLeftInPlace(tenant, report) {
  report.supportGapTickets = await prisma.supportTicket.count({
    where: { tenantId: tenant.id, botType: 'support', kind: { notIn: [...SUPPORT_TICKET_KINDS] } }
  });
}

async function main() {
  const tenants = await prisma.tenant.findMany({
    where: ONLY ? { slug: ONLY } : {}, select: { id: true, slug: true }, orderBy: { createdAt: 'asc' }
  });
  if (!tenants.length) {
    console.error(ONLY ? `[streams] no tenant with slug ${ONLY}` : '[streams] no tenants found');
    process.exitCode = 1;
    return;
  }

  console.log(`[streams] ${APPLY ? 'APPLY' : 'DRY RUN (nothing is written; add --apply to write)'} — ${tenants.length} tenant(s)`);
  const snapshot = { takenAt: new Date().toISOString(), supportLeads: [], salesTickets: [] };
  const totals = {};

  // First pass: counts only (also fills the snapshot), so --apply can save it
  // before writing anything.
  const plans = [];
  for (const tenant of tenants) {
    const report = {
      supportLeadsToTickets: 0, supportLeadsAlreadyTickets: 0,
      salesTicketsToLeads: 0, salesTicketsAlreadyLeads: 0, salesTicketsNoEmail: 0, supportGapTickets: 0
    };
    plans.push({ tenant, report });
  }

  if (APPLY) {
    // Snapshot first: a dry pass over every tenant collects the source rows.
    const dry = { supportLeads: [], salesTickets: [] };
    for (const { tenant } of plans) {
      dry.supportLeads.push(...await prisma.lead.findMany({ where: { tenantId: tenant.id, botType: 'support' } }));
      dry.salesTickets.push(...await prisma.supportTicket.findMany({ where: { tenantId: tenant.id, botType: 'sales' } }));
    }
    const dir = process.env.BACKFILL_OUT_DIR || os.tmpdir();
    const file = path.join(dir, `record-streams-snapshot-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify({ takenAt: snapshot.takenAt, ...dry }, null, 2));
    console.log(`[streams] snapshot of ${dry.supportLeads.length} support lead(s) and ${dry.salesTickets.length} sales ticket(s) saved to ${file}`);
  }

  for (const { tenant, report } of plans) {
    try {
      await moveSupportLeads(tenant, report, snapshot);
      await moveSalesTickets(tenant, report, snapshot);
      await countLeftInPlace(tenant, report);
    } catch (err) {
      console.error(`[streams] ${tenant.slug}: FAILED — ${err.message}`);
      process.exitCode = 1;
      continue;
    }
    for (const [k, v] of Object.entries(report)) totals[k] = (totals[k] || 0) + v;
    const touched = Object.values(report).some((v) => v > 0);
    if (touched) console.log(`[streams] ${tenant.slug}: ${JSON.stringify(report)}`);
  }

  const verb = APPLY ? 'moved' : 'would move';
  console.log('[streams] ──────────────');
  console.log(`[streams] support leads ${verb} to tickets: ${totals.supportLeadsToTickets || 0} (already tickets: ${totals.supportLeadsAlreadyTickets || 0})`);
  console.log(`[streams] sales tickets ${verb} to leads:   ${totals.salesTicketsToLeads || 0} (already leads: ${totals.salesTicketsAlreadyLeads || 0})`);
  console.log(`[streams] left in place, hidden: ${totals.salesTicketsNoEmail || 0} sales ticket(s) without an email, ` +
    `${totals.supportGapTickets || 0} support knowledge-gap ticket(s) (their misses are in Improvements)`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
