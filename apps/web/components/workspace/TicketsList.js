import { useEffect, useState } from 'react';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Select, Skeleton, Textarea, cx } from '../ui';
import { useToast } from '../ui/toast';
import { IconChevronDown, IconTicket } from '../ui/icons';
import { DOC_CATEGORIES } from '../../lib/documentCategories';
import { SummaryText, intentLine } from './ConversationParts';

// Your SUPPORT bot's follow-ups (services/recordStream.js on the API): the
// "Raise a ticket" form, visitors asking for a person or a demo, and emails
// left in a support chat. Sales contacts are Leads, never tickets; questions a
// bot couldn't answer are knowledge gaps, shown in Improvements.
const KINDS = {
  human_request: { label: 'Wants a person', tone: 'green' },
  demo_request: { label: 'Demo request', tone: 'success' },
  contact_request: { label: 'Left their email', tone: 'green' },
  support_form: { label: 'Ticket form', tone: 'green' }
};
const FALLBACK_KIND = { label: 'Ticket', tone: 'neutral' };

// The last mile of the feedback loop: write the missing answer right here, and
// it's published as a knowledge document (so the bots answer it next time) while
// the ticket is marked resolved — no detour to the Documents page. The question
// becomes the document's title on the server; this form only takes the answer.
function AnswerForm({ question, onSave, onCancel }) {
  const [answer, setAnswer] = useState('');
  const [category, setCategory] = useState('FAQ');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!answer.trim() || saving) return;
    setSaving(true);
    try {
      await onSave({ answer: answer.trim(), category });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-white/10 bg-panel-2/50 p-4">
      <p className="text-xs text-fg-3">
        Answering: <span className="text-fg-2">{question}</span>
      </p>
      <Field label="Your answer" hint="Published as a knowledge document the bots can use from the next message on.">
        <Textarea value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Write the answer the bot should have given…" autoFocus />
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="File under" className="w-48">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {DOC_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.short}</option>)}
          </Select>
        </Field>
        <div className="flex gap-2">
          <Button variant="primary" onClick={submit} loading={saving} disabled={!answer.trim()}>Publish answer</Button>
          <Button variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}

export default function TicketsList({ ws }) {
  const toast = useToast();
  const [tickets, setTickets] = useState(null);
  const [answeringId, setAnsweringId] = useState(null);
  const [openId, setOpenId] = useState(null); // the ticket whose AI summary is expanded
  useEffect(() => { ws.listTickets().then(setTickets).catch((e) => toast.error(e.message)); }, [ws]);

  const answer = async (ticket, payload) => {
    try {
      await ws.answerTicket(ticket.id, payload);
      // Reflect the resolution locally so the row updates without a refetch.
      setTickets((prev) => prev.map((t) => (t.id === ticket.id ? { ...t, status: 'answered' } : t)));
      setAnsweringId(null);
      toast.success('Answer published — the bots can use it now.');
    } catch (e) {
      toast.error(e.message);
    }
  };

  return (
    <Card>
      <CardHeader title="Support tickets"
        description="From your Support bot: visitors who raised a ticket, asked for a person or a demo, or left their email for a follow-up. Sales contacts are on the Leads page; questions the bots couldn't answer are under Documents → Improvements." />
      <div className="p-5">
        {!tickets ? <Skeleton className="h-32" /> : tickets.length === 0 ? (
          <EmptyState icon={<IconTicket className="h-5 w-5" />} title="No tickets">
            When a visitor raises a ticket, asks for a person or leaves their email with your Support bot, it shows up here.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.05]">
            {tickets.map((t) => {
              const kind = KINDS[t.kind] || FALLBACK_KIND;
              const isOpen = t.status === 'open';
              const expanded = openId === t.id;
              return (
                <li key={t.id} className="py-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      {t.visitorName && <p className="text-[13px] font-semibold text-fg">{t.visitorName}</p>}
                      <p className="text-sm text-fg">{t.query}</p>
                      {t.summary && !expanded && <p className="text-[13px] leading-relaxed text-fg-2">{intentLine(t.summary)}</p>}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        {t.contactEmail && (
                          <a href={`mailto:${t.contactEmail}`} className="text-xs text-brand-300 underline-offset-2 hover:underline">
                            {t.contactEmail}
                          </a>
                        )}
                        {t.contactPhone && <span className="text-xs text-fg-3">{t.contactPhone}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-fg-3">
                      <Badge tone={kind.tone}>{kind.label}</Badge>
                      <Badge tone={isOpen ? 'warning' : 'neutral'}>{t.status}</Badge>
                      <span>{new Date(t.createdAt).toLocaleString()}</span>
                      {t.summary && (
                        <Button variant="ghost" size="sm" onClick={() => setOpenId(expanded ? null : t.id)} aria-expanded={expanded}>
                          {expanded ? 'Hide' : 'Summary'}
                          <IconChevronDown className={cx('h-4 w-4 transition-transform', expanded && 'rotate-180')} />
                        </Button>
                      )}
                      {isOpen && answeringId !== t.id && (
                        <Button variant="secondary" size="sm" onClick={() => setAnsweringId(t.id)}>Add the answer</Button>
                      )}
                    </div>
                  </div>
                  {expanded && t.summary && (
                    <section className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
                      <h4 className="mb-2 text-[11px] font-medium uppercase tracking-[0.1em] text-fg-3">AI summary of the conversation</h4>
                      <SummaryText summary={t.summary} />
                    </section>
                  )}
                  {answeringId === t.id && (
                    <AnswerForm question={t.query} onSave={(payload) => answer(t, payload)} onCancel={() => setAnsweringId(null)} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}
