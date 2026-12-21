import { useMemo, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { clientWorkspace } from '../../lib/api';
import { Chip, Select, IconLock } from '../../components/orb';
import { LeadsTable, LeadDrawer, AlertRecipients } from '../../components/orb/leads';

// Leads & bookings page. The list is real (ws.listLeads → sales-bot captures:
// emails left in chat + "Book consultancy" form submissions). The backend only
// has NEW/CONTACTED status and a `source` (chat | consultancy_form), so the tabs
// and the status filter are trimmed to what exists. The drawer is now wired too:
// it shows the selected lead's real fields and changes status via
// ws.updateLeadStatus — fields the backend can't supply (booking/branch, CRM
// "where it went", language) are dropped rather than faked.

// API status → table pill. Only NEW/CONTACTED exist on a Lead.
const STATUS_PILL = {
  NEW: { label: 'New', tone: 'yellow' },
  CONTACTED: { label: 'Contacted', tone: 'neutral' }
};
// Status filter sent to the API (server-side filter). 'all' = no filter.
const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'NEW', label: 'New' },
  { value: 'CONTACTED', label: 'Contacted' }
];

const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); } catch { return ''; } };
const fmtTime = (iso) => { try { return new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }); } catch { return ''; } };
// The summary's "Intent:" line (services/leads.js buildSummaryPrompt), or its
// first line as a fallback.
const intentOf = (summary) => {
  const lines = String(summary || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const intent = lines.find((l) => /^intent:/i.test(l)) || lines[0] || '';
  return intent.replace(/^intent:\s*/i, '');
};

// One API lead → the row shape LeadsTable renders. A "consultancy_form" lead
// carries the visitor's name/phone and their typed request; an email left in
// chat leaves those null and shows the AI summary's intent instead.
const toRow = (l) => {
  const fromForm = l.source === 'consultancy_form';
  const askedSub = fromForm
    ? (l.message || 'Book a consultation')
    : l.summaryStatus === 'pending' ? 'Writing the summary…' : (intentOf(l.chatSummary) || 'No summary yet');
  return {
    id: l.id,
    name: l.name || 'Visitor',
    sub: fromForm ? 'Consultancy form' : 'From chat',
    phone: l.phone || 'No phone given',
    email: l.email || 'No email given',
    askedFor: fromForm ? 'Book a consultation' : 'Left an email',
    askedSub,
    when: fmtDate(l.createdAt),
    whenTime: fmtTime(l.createdAt),
    status: STATUS_PILL[l.status] || STATUS_PILL.NEW
  };
};

// TEMP — dummy leads to exercise the drawer when the API returns nothing. Shape
// matches ws.listLeads rows (LEAD_FIELDS). Remove once real leads exist.
const DUMMY_LEADS = [
  {
    id: 'dummy-1', source: 'chat', status: 'NEW', name: 'Ananya R.',
    phone: '+91 98765 43210', email: 'ananya@example.com',
    summaryStatus: 'ready', sessionId: 'dummy-session-1',
    chatSummary: 'Intent: Pricing and language support\nKey questions: Pricing for the annual plan, whether it supports Hindi.\nOutcome: Shared email, asked for a callback this week.\nFollow-up actions: Book a demo and confirm multilingual support.',
    createdAt: new Date(Date.now() - 2 * 3600e3).toISOString()
  },
  {
    id: 'dummy-2', source: 'consultancy_form', status: 'CONTACTED', name: 'Rahul M.',
    phone: '+91 91234 56780', email: 'rahul@example.com', message: 'Book a consultation for egg freezing',
    summaryStatus: 'ready', sessionId: null, chatSummary: null,
    createdAt: new Date(Date.now() - 26 * 3600e3).toISOString()
  }
];

export default function LeadsPage() {
  const [tab, setTab] = useState('all'); // 'all' | 'chat' | 'form' — client-side on `source`
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'NEW' | 'CONTACTED' — server-side
  const [openLead, setOpenLead] = useState(null); // the raw lead whose drawer is open
  const router = useRouter();

  const ws = useMemo(() => clientWorkspace(), []);
  const { data, isLoading, error } = useQuery({
    queryKey: ['orb-leads', statusFilter],
    queryFn: () => ws.listLeads({ status: statusFilter })
  });
  const counts = data?.counts;
  // TEMP: fall back to DUMMY_LEADS when the API has none, so the drawer can be checked.
  const apiLeads = data?.leads?.length ? data.leads : DUMMY_LEADS;

  // Tabs filter by `source` client-side (the API has no source param); counts
  // are the tenant's unfiltered totals, for the chip labels.
  const total = counts?.total ?? 0;
  const formCount = counts?.fromForm ?? 0;
  const tabs = [
    { key: 'all', label: 'All', count: counts ? String(total) : undefined },
    { key: 'chat', label: 'From chat', count: counts ? String(total - formCount) : undefined },
    { key: 'form', label: 'Consultancy form', count: counts ? String(formCount) : undefined }
  ];
  const visible = tab === 'form' ? apiLeads.filter((l) => l.source === 'consultancy_form')
    : tab === 'chat' ? apiLeads.filter((l) => l.source !== 'consultancy_form')
      : apiLeads;
  const rows = visible.map(toRow);

  const subtitle = isLoading ? 'Loading…'
    : error ? (error.message || 'Could not load leads')
      : `${total} ${total === 1 ? 'person' : 'people'} · newest first`;
  const footerNote = isLoading ? 'Loading leads…'
    : rows.length === 0 ? 'No leads yet'
      : `Showing ${rows.length} of ${total}`;

  return (
    <>
      <Head><title>Leads & bookings · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 lg:gap-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h1 className="orb-page-title text-orb-ink">Leads &amp; bookings</h1>
              <p className="mt-1 orb-body text-orb-secondary">Everyone who left their details with Orb, and what they asked for.</p>
            </div>
          </div>

          <AlertRecipients />

          {/* Mobile status filter — on desktop it lives inside the table header */}
          <div className="lg:hidden">
            <Select ariaLabel="Status" value={statusFilter} options={STATUS_OPTIONS} onChange={(e) => setStatusFilter(e.target.value)} />
          </div>

          {/* Tabs — scroll sideways on mobile, wrap on desktop */}
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:pb-0">
            {tabs.map((t) => <Chip key={t.key} selected={tab === t.key} count={t.count} onClick={() => setTab(t.key)} className="shrink-0">{t.label}</Chip>)}
          </div>

          <LeadsTable
            subtitle={subtitle}
            statusValue={statusFilter}
            statusOptions={STATUS_OPTIONS}
            onStatus={(e) => setStatusFilter(e.target.value)}
            leads={rows}
            footerNote={footerNote}
            onOpen={(row) => setOpenLead(apiLeads.find((l) => l.id === row.id) || null)}
          />

          <div className="flex items-center gap-2 px-1">
            <span className="text-orb-tertiary"><IconLock size={14} /></span>
            <span className="orb-small text-orb-secondary">Full contact details show on this page only, and only to your team. Everywhere else they’re masked.</span>
          </div>
      </div>

      <LeadDrawer
        open={!!openLead}
        onClose={() => setOpenLead(null)}
        lead={openLead}
        onOpenConversation={() => router.push('/conversations')}
      />
    </>
  );
}

LeadsPage.getLayout = orbLayout;
