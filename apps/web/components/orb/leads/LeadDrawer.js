import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Drawer, Button, Pill, Select, IconSpark } from '..';
import { useSession } from '../../shell/DashboardShell';

// Right drawer: a single real lead (ws.listLeads row). Wired: the status select
// changes it via ws.updateLeadStatus (invalidating the leads list), the "Where
// it went → Zoho CRM" row shows only when a CRM is connected (ws.getCrmStatus),
// and "Open conversation" opens the lead's session (onOpenConversation).
// Fields the API can't supply (booking/branch, language) are dropped, not faked.

// The API stores only NEW / CONTACTED. Shown here as the two business states.
const STATUS_OPTIONS = [
  { value: 'CONTACTED', label: 'Booked' },
  { value: 'NEW', label: 'Not contacted' }
];
const STATUS_PILL = {
  CONTACTED: { label: 'Booked', tone: 'blue' },
  NEW: { label: 'Not contacted', tone: 'yellow' }
};
const fmtDateTime = (iso) => { try { return new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }); } catch { return ''; } };

// The AI summary's labelled lines (services/leads.js buildSummaryPrompt):
// Intent / Key questions / Outcome / Follow-up actions. Each label is set apart;
// older unlabelled summaries just render as plain lines. Mirrors the dashboard
// SummaryText, in Orb tokens.
const SUMMARY_LABELS = /^(intent|key questions|outcome|follow-up actions):\s*/i;
function SummaryLines({ text }) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return (
    <div className="mt-1.5 flex flex-col gap-1 orb-small text-orb-secondary">
      {lines.map((line, i) => {
        const label = line.match(SUMMARY_LABELS);
        if (!label) return <p key={i} className={line.startsWith('•') ? 'pl-3' : ''}>{line}</p>;
        const rest = line.slice(label[0].length);
        return (
          <p key={i} className={i > 0 ? 'pt-1' : ''}>
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-orb-tertiary">{label[1]}</span>
            {rest && <span className="ml-2 text-orb-ink">{rest}</span>}
          </p>
        );
      })}
    </div>
  );
}

function Row({ label, value, action, onAction }) {
  return (
    <div className="grid grid-cols-[120px_1fr_auto] items-center gap-3 border-b border-orb-hairline py-2.5 last:border-b-0">
      <span className="orb-small text-orb-secondary">{label}</span>
      <span className="orb-body text-orb-ink">{value}</span>
      {action && <button type="button" onClick={onAction} className="orb-small-medium text-orb-ink hover:underline focus:outline-none">{action}</button>}
    </div>
  );
}

const Section = ({ title, children }) => (
  <div className="mt-4 rounded-xl border border-orb-hairline px-4 py-3 first:mt-0 lg:mt-5 lg:rounded-none lg:border-0 lg:px-0 lg:py-0">
    <p className="mb-1 orb-body-strong text-orb-ink">{title}</p>
    {children}
  </div>
);

export default function LeadDrawer({ open, onClose, lead, onOpenConversation }) {
  const { ws } = useSession();
  const qc = useQueryClient();
  const [status, setStatus] = useState('NEW');

  // Keep the select in sync with whichever lead is open.
  useEffect(() => { if (lead) setStatus(lead.status || 'NEW'); }, [lead]);

  // CRM connection — the "Where it went → Zoho" row shows only when connected.
  const { data: crm } = useQuery({ queryKey: ['orb-crm'], queryFn: () => ws.getCrmStatus(), enabled: open });

  const statusMutation = useMutation({
    mutationFn: (next) => ws.updateLeadStatus(lead.id, next),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orb-leads'] })
  });

  if (!lead) return null;

  const fromForm = lead.source === 'consultancy_form';
  const name = lead.name || 'Visitor';
  const subtitle = `${fromForm ? 'Consultancy form' : 'From chat'} · ${fmtDateTime(lead.createdAt)}`;
  const pill = STATUS_PILL[status] || STATUS_PILL.NEW;
  const summaryBody = lead.chatSummary || (fromForm && lead.message) || '';

  const changeStatus = (next) => { setStatus(next); statusMutation.mutate(next); };
  const copyPhone = () => { try { navigator.clipboard?.writeText(lead.phone || ''); } catch { /* clipboard blocked */ } };

  const footer = (
    <div className="flex items-center gap-3 lg:justify-end">
      <Button
        className="h-11 flex-1 justify-center lg:h-7 lg:flex-none"
        onClick={() => onOpenConversation?.()}
      >
        Open conversation
      </Button>
    </div>
  );

  return (
    <Drawer open={open} onClose={onClose} width={540} title={<span className="inline-flex items-center gap-2">{name} <Pill tone={pill.tone}>{pill.label}</Pill></span>} description={subtitle} footer={footer}>
      <div className="flex flex-col">
        <div className="flex flex-wrap items-center gap-3 pb-4">
          <span className="orb-small text-orb-secondary">Status</span>
          <Select value={status} onChange={(e) => changeStatus(e.target.value)} options={STATUS_OPTIONS} ariaLabel="Lead status" />
          {statusMutation.isError && <span className="orb-small text-orb-ink">Couldn’t update — try again.</span>}
        </div>

        <Section title="Contact">
          <Row label="Phone" value={lead.phone || 'No phone given'} action={lead.phone ? 'Copy' : undefined} onAction={copyPhone} />
          <Row label="Email" value={lead.email || 'No email given'} />
        </Section>

        <div className="mt-5 rounded-xl bg-orb-subtle px-4 py-3">
          <p className="flex items-center gap-1.5 orb-small-strong text-orb-ink">
            <IconSpark size={14} /> AI summary
            <span className="ml-auto orb-small text-orb-tertiary">{fmtDateTime(lead.createdAt)}</span>
          </p>
          {lead.summaryStatus === 'pending'
            ? <p className="mt-1.5 orb-small text-orb-secondary">Writing the summary…</p>
            : summaryBody
              ? <SummaryLines text={summaryBody} />
              : <p className="mt-1.5 orb-small text-orb-secondary">No summary yet</p>}
        </div>

        {crm?.connected && (
          <Section title="Where it went">
            <Row label="Zoho CRM" value={`Lead added · ${fmtDateTime(lead.createdAt)}`} action="Open in Zoho" onAction={() => window.open('https://crm.zoho.com', '_blank', 'noopener')} />
          </Section>
        )}
      </div>
    </Drawer>
  );
}
