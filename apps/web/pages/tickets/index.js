import { useMemo, useState } from 'react';
import Head from 'next/head';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { clientWorkspace } from '../../lib/api';
import { Segmented, cx } from '../../components/orb';
import { TicketList, PersonDetail, EscalationConfig, TicketsEmptyState } from '../../components/orb/tickets';

// ── Tickets → real support tickets (ws.listTickets). Each row shows kind +
// status badges, the query (line 1) and AI summary (line 2); the detail shows
// them in full plus an answer composer (ws.answerTicket). Only API-available
// fields are mapped (language / contact preference / transcript not available).
const fmtDateTime = (iso) => { try { return new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
const waitingLabel = (iso) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `Waiting ${mins} min`;
  if (mins < 1440) return `Waiting ${Math.round(mins / 60)} h`;
  return `Waiting ${Math.round(mins / 1440)} d`;
};
// Ticket kind → badge. Mirrors the dashboard TicketsList kinds.
const KIND_BADGE = {
  human_request: { label: 'Wants a person', tone: 'blue' },
  demo_request: { label: 'Demo request', tone: 'tint' },
  contact_request: { label: 'Left their email', tone: 'neutral' },
  support_form: { label: 'Ticket form', tone: 'neutral' }
};
const badgesFor = (t) => [
  KIND_BADGE[t.kind] || { label: 'Ticket', tone: 'neutral' },
  { label: t.status, tone: t.status === 'open' ? 'yellow' : 'neutral' }
];
const toPersonItem = (t) => ({
  id: t.id,
  badges: badgesFor(t),
  title: t.query,
  sub: t.summary || 'No summary yet',
  right: waitingLabel(t.createdAt)
});
const toPersonDetail = (t) => ({
  id: t.id,
  badges: badgesFor(t),
  status: t.status,
  waiting: waitingLabel(t.createdAt),
  query: t.query,
  summary: t.summary || null,
  meta: `Asked ${fmtDateTime(t.createdAt)}${t.source ? ` · ${t.source}` : ''}`,
  reach: { phone: t.contactPhone || 'Not given', email: t.contactEmail || 'Not given' },
  footer: 'Full contact details show on this page only, and only to your team. Everywhere else they’re masked.'
});

// Tickets page. Reads real support tickets from the API (ws.listTickets) and
// maps them onto the list + detail panes.

export default function TicketsPage() {
  const [selP, setSelP] = useState(null);
  const [openId, setOpenId] = useState(null); // mobile: null = list view, else the open ticket
  const [view, setView] = useState('tickets'); // header toggle: 'tickets' | 'escalation'

  // "Asked for a person" tab — real support tickets (kind human_request), oldest
  // first ("longest waiting").
  const ws = useMemo(() => clientWorkspace(), []);
  const { data: tickets, isLoading: ticketsLoading, error: ticketsError } = useQuery({
    queryKey: ['orb-tickets'],
    queryFn: () => ws.listTickets()
  });
  const personTickets = useMemo(
    () => (tickets || []).slice().sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)),
    [tickets]
  );
  const qc = useQueryClient();
  const answerMutation = useMutation({
    mutationFn: ({ id, answer, category }) => ws.answerTicket(id, { answer, category }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orb-tickets'] })
  });
  const personItems = personTickets.map(toPersonItem);
  const selectedTicket = personTickets.find((t) => t.id === selP) || personTickets[0] || null;
  const personDetail = selectedTicket ? toPersonDetail(selectedTicket) : null;
  const personHeader = ticketsLoading ? 'Loading…'
    : ticketsError ? (ticketsError.message || 'Could not load tickets')
      : `${personTickets.length} waiting · longest first`;

  return (
    <>
      <Head><title>Tickets · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="orb-page-title text-orb-ink">Tickets</h1>
              <p className="mt-1 orb-body text-orb-secondary">Questions Orb couldn’t answer, grouped by meaning, and visitors who asked for a person.</p>
            </div>
            {/* Header toggle: Tickets list | Escalation config (two-button segmented). */}
            <Segmented
              ariaLabel="View"
              value={view}
              onChange={setView}
              options={[{ value: 'tickets', label: 'Tickets' }, { value: 'escalation', label: 'Escalation' }]}
            />
          </div>

          {view === 'tickets' ? (
            personTickets.length === 0 && !ticketsLoading && !ticketsError ? (
              /* First-time / empty state — no tickets yet. */
              <TicketsEmptyState onSetupEscalation={() => setView('escalation')} />
            ) : (
              /* Desktop: two-pane card. Mobile: list screen → detail full-screen with Back. */
              <div className="lg:grid lg:h-[calc(100vh-232px)] lg:grid-cols-[400px_1fr] lg:overflow-hidden lg:rounded-2xl lg:border lg:border-orb-hairline lg:bg-orb-white">
                <TicketList header={personHeader} items={personItems} selectedId={selectedTicket?.id} onSelect={(id) => { setSelP(id); setOpenId(id); }} className={cx('lg:border-r lg:border-orb-hairline', openId ? 'hidden lg:flex' : 'flex')} />
                <div className={cx('lg:block lg:min-h-0 lg:overflow-hidden', openId ? 'block' : 'hidden lg:block')}>
                  {personDetail && <PersonDetail person={personDetail} onBack={() => setOpenId(null)} onAnswer={(payload) => answerMutation.mutateAsync({ id: selectedTicket.id, ...payload })} className="lg:h-full" />}
                </div>
              </div>
            )
          ) : (
            <EscalationConfig />
          )}
      </div>
    </>
  );
}

TicketsPage.getLayout = orbLayout;
