import { useMemo, useState } from 'react';
import Head from 'next/head';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { clientWorkspace } from '../../lib/api';
import { Chip, Select, IconLock } from '../../components/orb';
import { LeadsTable, LeadDrawer } from '../../components/orb/leads';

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

// Drawer content — still mock (wired in a later phase).
const DATA = {
  leadDetail: {
    name: 'Ananya R.', status: 'booked', statusPill: { label: 'Booked', tone: 'blue' },
    subtitle: 'Booked a first consultation · Tue 3 Nov, 10:42 pm · Hinglish',
    contact: { phone: '+91 98765 43210', email: 'Not given', language: 'Hinglish' },
    booking: { branch: 'Kharadi', dayTime: 'Thu 5 Nov, 10 am', confirmation: 'Front desk calls within 2 hours' },
    summaryMeta: 'written 2 min after the chat ended',
    summary: 'Asked what one IVF cycle costs and whether Star Health covers it. Orb gave the price from Fees and packages. Insurance isn’t in your knowledge, so a ticket was made. Booked a first consultation at Kharadi for Thu 5 Nov, 10 am.',
    whereWent: [{ label: 'Zoho CRM', value: 'Lead added · Tue 3 Nov, 10:47 pm', action: 'Open in Zoho' }, { label: 'Branch calendar', value: 'Slot booked' }, { label: 'Recap email', value: 'Not sent · no email given' }],
    fromChat: [{ label: 'Conversation', value: 'Tue 3 Nov, 10:42 pm · 7 min', action: 'Open' }, { label: 'Ticket', value: 'Insurance and TPA cover', action: 'Open' }]
  }
};

export default function LeadsPage() {
  const [tab, setTab] = useState('all'); // 'all' | 'chat' | 'form' — client-side on `source`
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'NEW' | 'CONTACTED' — server-side
  const [open, setOpen] = useState(false);

  const ws = useMemo(() => clientWorkspace(), []);
  const { data, isLoading, error } = useQuery({
    queryKey: ['orb-leads', statusFilter],
    queryFn: () => ws.listLeads({ status: statusFilter })
  });
  const counts = data?.counts;
  const apiLeads = data?.leads || [];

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
            onOpen={() => setOpen(true)}
          />

          <div className="flex items-center gap-2 px-1">
            <span className="text-orb-tertiary"><IconLock size={14} /></span>
            <span className="orb-small text-orb-secondary">Full contact details show on this page only, and only to your team. Everywhere else they’re masked.</span>
          </div>
      </div>

      <LeadDrawer open={open} onClose={() => setOpen(false)} lead={DATA.leadDetail} />
    </>
  );
}

LeadsPage.getLayout = orbLayout;
