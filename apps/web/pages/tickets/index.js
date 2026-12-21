import { useMemo, useState } from 'react';
import Head from 'next/head';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { clientWorkspace } from '../../lib/api';
import { Segmented, cx } from '../../components/orb';
import { useTickets, QK } from '../../components/orb/queries';
import { TicketList, PersonDetail, UnansweredDetail, EscalationConfig, TicketsEmptyState } from '../../components/orb/tickets';

// ── Tickets → real support tickets (ws.listTickets). Two sub-tabs over the SAME
// data, split by the ticket's own fields (no grouping model, no extra endpoint):
//   • Unanswered       — status 'open': needs a written answer. UnansweredDetail's
//                        composer publishes it as a knowledge FAQ (ws.answerTicket).
//   • Asked for a person — kind 'human_request': wants a human. PersonDetail.
// Only API-available fields are mapped (language / contact preference / transcript
// not available).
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
const toItem = (t) => ({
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
// One open ticket → the UnansweredDetail pane. Single-ticket, so `asked`/`contacts`
// carry one entry each; the composer saves the answer via onAnswer.
const toUnansweredDetail = (t) => ({
  title: t.query,
  pill: { label: t.status, tone: t.status === 'open' ? 'yellow' : 'neutral' },
  meta: `Asked ${fmtDateTime(t.createdAt)}${t.source ? ` · ${t.source}` : ''}`,
  asked: [{ q: t.query, meta: waitingLabel(t.createdAt) }],
  orbReply: t.summary || 'Orb couldn’t answer this confidently from your current knowledge.',
  orbNote: t.confidence != null ? `Match confidence ${Math.round(t.confidence * 100)}%` : '',
  waitingLabel: 'Who’s waiting',
  contacts: [{ name: t.visitorName || 'Visitor', contact: t.contactEmail || t.contactPhone || 'No contact given', date: fmtDateTime(t.createdAt) }]
});

const SUBTABS = [
  { value: 'unanswered', label: 'Unanswered' },
  { value: 'person', label: 'Asked for a person' }
];

export default function TicketsPage() {
  const [view, setView] = useState('tickets'); // header toggle: 'tickets' | 'escalation'
  const [subtab, setSubtab] = useState('unanswered'); // 'unanswered' | 'person'
  const [selId, setSelId] = useState(null);
  const [openId, setOpenId] = useState(null); // mobile: null = list view, else the open ticket

  const ws = useMemo(() => clientWorkspace(), []);
  const qc = useQueryClient();
  const { data: tickets, isLoading, error } = useTickets();

  // Unanswered = open tickets (oldest first). Asked for a person = human_request.
  const list = useMemo(() => {
    const all = tickets || [];
    const rows = subtab === 'person'
      ? all.filter((t) => t.kind === 'human_request')
      : all.filter((t) => t.status === 'open');
    return rows.slice().sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  }, [tickets, subtab]);

  const answerMutation = useMutation({
    mutationFn: ({ id, answer, category }) => ws.answerTicket(id, { answer, category }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.tickets }); qc.invalidateQueries({ queryKey: QK.documents }); qc.invalidateQueries({ queryKey: QK.readiness }); setOpenId(null); setSelId(null); }
  });
  const answering = answerMutation.isPending || answerMutation.isLoading;

  const items = list.map(toItem);
  const selected = list.find((t) => t.id === selId) || list[0] || null;
  const header = isLoading ? 'Loading…'
    : error ? (error.message || 'Could not load tickets')
      : subtab === 'person' ? `${list.length} waiting · longest first` : `${list.length} to answer · longest first`;

  const changeSubtab = (v) => { setSubtab(v); setSelId(null); setOpenId(null); };

  const noneAtAll = !isLoading && !error && (tickets || []).length === 0;

  return (
    <>
      <Head><title>Tickets · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="orb-page-title text-orb-ink">Tickets</h1>
              <p className="mt-1 orb-body text-orb-secondary">Questions Orb couldn’t answer, and visitors who asked for a person.</p>
            </div>
            <Segmented
              ariaLabel="View"
              value={view}
              onChange={setView}
              options={[{ value: 'tickets', label: 'Tickets' }, { value: 'escalation', label: 'Escalation' }]}
            />
          </div>

          {view === 'tickets' ? (
            noneAtAll ? (
              <TicketsEmptyState onSetupEscalation={() => setView('escalation')} />
            ) : (
              <>
                <Segmented ariaLabel="Ticket type" value={subtab} onChange={changeSubtab} options={SUBTABS} className="self-start" />

                {list.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-orb-light-grey bg-orb-subtle p-6 text-center orb-body text-orb-secondary">
                    {subtab === 'person' ? 'No one is waiting for a person right now.' : 'Nothing to answer — every ticket has been handled.'}
                  </div>
                ) : (
                  /* Desktop: two-pane card. Mobile: list screen → detail full-screen with Back. */
                  <div className="lg:grid lg:h-[calc(100vh-280px)] lg:grid-cols-[400px_1fr] lg:overflow-hidden lg:rounded-2xl lg:border lg:border-orb-hairline lg:bg-orb-white">
                    <TicketList header={header} items={items} selectedId={selected?.id} onSelect={(id) => { setSelId(id); setOpenId(id); }} className={cx('lg:border-r lg:border-orb-hairline', openId ? 'hidden lg:flex' : 'flex')} />
                    <div className={cx('lg:block lg:min-h-0 lg:overflow-hidden', openId ? 'block' : 'hidden lg:block')}>
                      {selected && (subtab === 'person' ? (
                        <PersonDetail person={toPersonDetail(selected)} onBack={() => setOpenId(null)} onAnswer={(payload) => answerMutation.mutateAsync({ id: selected.id, ...payload })} className="lg:h-full" />
                      ) : (
                        <UnansweredDetail key={selected.id} ticket={toUnansweredDetail(selected)} onBack={() => setOpenId(null)} saving={answering} onAnswer={(payload) => answerMutation.mutateAsync({ id: selected.id, ...payload })} className="lg:h-full" />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )
          ) : (
            <EscalationConfig />
          )}
      </div>
    </>
  );
}

TicketsPage.getLayout = orbLayout;
