import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, ButtonLink, Card, CardHeader, EmptyState, Segmented, Skeleton, Spinner, cx } from '../ui';
import { useToast } from '../ui/toast';
import { IconChevronDown, IconInbox, IconMail } from '../ui/icons';
import { BOTS, SummaryText, intentLine } from './ConversationParts';

// Visitors your SALES bot captured (services/leads.js on the API), newest
// first: the Book-consultancy form and emails left in a sales chat. The
// support bot's contacts are Tickets, never Leads (services/recordStream.js),
// so there's no bot filter here. Each card shows the AI summary's one-line
// intent; open it for the full summary and the conversation itself. While any
// summary is still being written, the list refreshes itself every few seconds.
// The status filter is applied by the API (GET /leads?status=).

const STATUSES = {
  NEW: { label: 'New', tone: 'warning' },
  CONTACTED: { label: 'Contacted', tone: 'success' }
};
const STATUS_FILTERS = [{ value: 'all', label: 'All' }, { value: 'NEW', label: 'New' }, { value: 'CONTACTED', label: 'Contacted' }];
const POLL_MS = 8000;

function SummaryPreview({ lead }) {
  if (lead.summaryStatus === 'pending') {
    return <p className="flex items-center gap-2 text-[13px] text-fg-3"><Spinner className="h-3.5 w-3.5" /> Writing the summary…</p>;
  }
  if (lead.summaryStatus === 'failed' || !lead.chatSummary) {
    return <p className="text-[13px] text-fg-3">No summary for this one — open it to read the conversation.</p>;
  }
  return <p className="text-[13px] leading-relaxed text-fg-2">{intentLine(lead.chatSummary)}</p>;
}

function LeadCard({ lead, onStatus, busy, onOpenSession }) {
  const [open, setOpen] = useState(false);
  const bot = BOTS[lead.botType] || BOTS.support;
  const status = STATUSES[lead.status] || STATUSES.NEW;
  const contacted = lead.status === 'CONTACTED';
  // Lead that came from the in-chat "Book consultancy" form, rather than an
  // email left mid-chat. It carries the visitor's name/phone and their request.
  const fromForm = lead.source === 'consultancy_form';

  return (
    <li className="rounded-xl border border-white/[0.06] bg-white/[0.02]">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {lead.name && <span className="text-sm font-semibold text-fg">{lead.name}</span>}
            <a href={`mailto:${lead.email}`} className={cx('truncate underline-offset-2 hover:underline', lead.name ? 'text-[13px] text-fg-2' : 'text-sm font-medium text-fg')}>{lead.email}</a>
            <Badge tone={bot.tone}>{bot.label}</Badge>
            <Badge tone={status.tone} dot={!contacted}>{status.label}</Badge>
            {fromForm && <Badge tone="neutral">Consultancy form</Badge>}
          </div>
          {lead.phone && <p className="text-xs text-fg-3">{lead.phone}</p>}
          {fromForm && lead.message
            ? <p className="text-[13px] leading-relaxed text-fg-2">{lead.message}</p>
            : <SummaryPreview lead={lead} />}
          <p className="text-xs text-fg-3">{new Date(lead.createdAt).toLocaleString()}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ButtonLink href={`mailto:${lead.email}`} size="sm"><IconMail className="h-4 w-4" /> Email</ButtonLink>
          <Button size="sm" variant={contacted ? 'ghost' : 'secondary'} loading={busy}
            onClick={() => onStatus(lead, contacted ? 'NEW' : 'CONTACTED')}>
            {contacted ? 'Mark as new' : 'Mark contacted'}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? 'Hide' : 'Details'}
            <IconChevronDown className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} />
          </Button>
        </div>
      </div>

      {open && (
        <div className="space-y-4 border-t border-white/[0.06] p-4">
          {fromForm && (lead.message || lead.phone) && (
            <section>
              <h4 className="mb-2 text-[11px] font-medium uppercase tracking-[0.1em] text-fg-3">Consultancy request</h4>
              {lead.phone && <p className="text-[13px] text-fg-2"><span className="text-fg-3">Phone:</span> {lead.phone}</p>}
              {lead.message && <p className="mt-1 whitespace-pre-line text-[13px] leading-relaxed text-fg-2">{lead.message}</p>}
            </section>
          )}
          <section>
            <h4 className="mb-2 text-[11px] font-medium uppercase tracking-[0.1em] text-fg-3">AI summary</h4>
            {lead.chatSummary ? <SummaryText summary={lead.chatSummary} /> : <SummaryPreview lead={lead} />}
            {lead.confirmationSentAt && (
              <p className="mt-3 text-xs text-fg-3">Confirmation email sent {new Date(lead.confirmationSentAt).toLocaleString()}</p>
            )}
            {lead.sessionId && onOpenSession && (
              <button type="button" onClick={() => onOpenSession(lead.sessionId)}
                className="mt-3 text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
                Open session #{lead.sessionId.slice(0, 8)}
              </button>
            )}
          </section>
        </div>
      )}
    </li>
  );
}

// onOpenSession(sessionId): optional, opens the lead's conversation (session drawer).
export default function LeadsPanel({ ws, onOpenSession }) {
  const toast = useToast();
  const [data, setData] = useState(null); // { leads, counts } for the current filter
  const [statusFilter, setStatusFilter] = useState('all');
  const [busyId, setBusyId] = useState(null);
  const latest = useRef(0);

  // Filters are applied by the API. Only the newest request's answer is
  // kept, so clicking through filters quickly never shows a stale list.
  const load = useCallback(() => {
    const id = ++latest.current;
    return ws.listLeads({ status: statusFilter }).then((res) => {
      if (id === latest.current) setData(res);
    });
  }, [ws, statusFilter]);

  useEffect(() => {
    setData((d) => (d ? { ...d, leads: null } : d)); // keep counts, show the list as loading
    load().catch((e) => toast.error(e.message));
  }, [load]);

  // Summaries are written in the background; refresh until they're all in.
  const pending = !!data?.leads?.some((l) => l.summaryStatus === 'pending');
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(() => { load().catch(() => {}); }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending, load]);

  const setStatus = async (lead, status) => {
    setBusyId(lead.id);
    try {
      await ws.updateLeadStatus(lead.id, status);
      await load(); // counts change, and the lead may no longer match the status filter
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const counts = data?.counts;
  const label = (opt, n) => (counts ? `${opt.label} (${n})` : opt.label);
  const statusOptions = STATUS_FILTERS.map((o) => ({ ...o, label: label(o, o.value === 'all' ? counts?.total : counts?.[o.value]) }));
  const leads = data?.leads;

  return (
    <Card>
      <CardHeader icon={<IconInbox className="h-4 w-4" />} title="Sales leads"
        description={counts
          ? `${counts.total} total · ${counts.NEW} waiting for follow-up${counts.fromForm ? ` · ${counts.fromForm} from the consultancy form` : ''}`
          : 'Loading…'} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-5 py-3">
        <Segmented label="Filter by status" options={statusOptions} value={statusFilter} onChange={setStatusFilter} />
        <p className="text-xs text-fg-3">From your Sales bot. Support contacts are on the Tickets page.</p>
      </div>
      <div className="p-5">
        {!leads ? <Skeleton className="h-32" /> : counts.total === 0 ? (
          <EmptyState icon={<IconInbox className="h-5 w-5" />} title="No leads yet">
            When a visitor books a consultancy or shares their email with your Sales bot, they'll show up here with a summary of the chat.
          </EmptyState>
        ) : leads.length === 0 ? (
          <EmptyState icon={<IconInbox className="h-5 w-5" />} title="Nothing matches these filters" />
        ) : (
          <ul className="space-y-3">
            {leads.map((lead) => (
              <LeadCard key={lead.id} lead={lead} onStatus={setStatus} busy={busyId === lead.id} onOpenSession={onOpenSession} />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
