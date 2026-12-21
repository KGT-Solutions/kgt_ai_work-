import { useState } from 'react';
import { Pill, Button, Textarea, Select, OrbMark, MobileIcon } from '..';

// Right pane for the "Unanswered" tab: an open ticket's question, what Orb told
// them, who's waiting, and the "Add the answer" composer — wired to onAnswer,
// which publishes the answer as a knowledge FAQ (ws.answerTicket) and resolves
// the ticket. Design-only affordances (Mark as done, See all, Open conversation,
// Open in Leads) render only when their handler/data is supplied, so the same
// component serves a single ticket cleanly. Mobile (7A.2): full-screen with Back,
// composer promoted to the top (needs-you-first).

// Composer category → API DocumentCategory enum (answerTicket's `category`).
const CATEGORY_OPTIONS = [
  { value: 'FAQ', label: 'FAQ' },
  { value: 'CUSTOM_POLICY', label: 'Policies & pricing' },
  { value: 'CORE_OVERVIEW', label: 'Company overview' }
];

export default function UnansweredDetail({ ticket, className = '', onBack, onAnswer, saving = false, onMarkDone, onOpenConversation, onOpenLeads }) {
  const [answer, setAnswer] = useState(ticket?.answerText || '');
  const [category, setCategory] = useState('FAQ');
  if (!ticket) return null;

  const canSave = !!answer.trim() && !saving;

  // Rendered twice (mobile at top, desktop at bottom); both bind the same state,
  // and only one is ever visible, so they stay in sync.
  const composer = (
    <div className="rounded-xl border border-orb-hairline p-4 lg:p-5">
      <p className="orb-body-strong text-orb-ink">Add the answer</p>
      <p className="mt-0.5 orb-small text-orb-secondary">Write it once. Orb uses it from the very next question.</p>
      <Textarea className="mt-3" rows={4} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Type the answer your team would give…" />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="orb-small-medium text-orb-secondary">Category</span>
          <Select value={category} onChange={(e) => setCategory(e.target.value)} options={CATEGORY_OPTIONS} ariaLabel="Category" />
        </div>
        <Button variant="primary" size="onb" className={`lg:w-auto ${canSave ? '' : 'opacity-45'}`} disabled={!canSave} onClick={() => onAnswer?.({ answer: answer.trim(), category })}>
          {saving ? 'Saving…' : 'Save to knowledge'}
        </Button>
      </div>
      {ticket.answerNote && <p className="mt-2 orb-small text-orb-secondary">{ticket.answerNote}</p>}
    </div>
  );

  return (
    <div className={`orb-scrollbar flex flex-col overflow-y-auto ${className}`}>
      <div className="flex items-start gap-3 border-b border-orb-hairline px-4 py-4 lg:px-6">
        {/* Back — mobile only (full-screen detail page, 7A.2). */}
        {onBack && (
          <button type="button" onClick={onBack} aria-label="Back" className="-ml-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-orb-ink hover:bg-orb-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink lg:hidden">
            <MobileIcon name="back" size={22} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="orb-card-title text-orb-ink">{ticket.title}</span>
            {ticket.pill && <Pill tone={ticket.pill.tone}>{ticket.pill.label}</Pill>}
          </div>
          {ticket.meta && <p className="mt-1 orb-small text-orb-secondary">{ticket.meta}</p>}
          {onMarkDone && <Button size="onbBack" className="mt-3 lg:hidden" onClick={onMarkDone}>Mark as done</Button>}
        </div>
        {onMarkDone && <Button className="hidden shrink-0 lg:inline-flex" onClick={onMarkDone}>Mark as done</Button>}
      </div>

      <div className="px-4 py-5 lg:px-6">
        {/* Mobile: the answer composer comes first (needs-you-first). */}
        <div className="mb-6 lg:hidden">{composer}</div>

        {ticket.asked?.length > 0 && (
          <>
            <div className="flex items-center justify-between">
              <p className="orb-body-strong text-orb-ink">How visitors asked</p>
              {ticket.seeAll && <button type="button" className="orb-small-medium text-orb-ink hover:underline focus:outline-none">{ticket.seeAll}</button>}
            </div>
            <ul className="mt-3 divide-y divide-orb-hairline">
              {ticket.asked.map((a, i) => (
                <li key={i} className="flex items-start justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="orb-body text-orb-ink">{a.q}</p>
                    {a.meta && <p className="mt-0.5 orb-small text-orb-secondary">{a.meta}</p>}
                  </div>
                  {onOpenConversation && <button type="button" onClick={() => onOpenConversation(a)} className="shrink-0 orb-small-medium text-orb-ink hover:underline focus:outline-none">Open conversation</button>}
                </li>
              ))}
            </ul>
          </>
        )}

        {ticket.orbReply && (
          <div className="mt-5 rounded-xl bg-orb-subtle p-4">
            <p className="orb-body-strong text-orb-ink">What Orb told them</p>
            <div className="mt-2 flex gap-2.5">
              <OrbMark size={28} />
              <p className="orb-body text-orb-ink">{ticket.orbReply}</p>
            </div>
            {ticket.orbNote && <p className="mt-2 orb-small text-orb-secondary">{ticket.orbNote}</p>}
          </div>
        )}

        {ticket.contacts?.length > 0 && (
          <>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <p className="orb-body-strong text-orb-ink">{ticket.waitingLabel || 'Who’s waiting'}</p>
              {onOpenLeads && <Button className="hidden lg:inline-flex" onClick={onOpenLeads}>Open in Leads &amp; bookings</Button>}
            </div>
            <ul className="mt-2 divide-y divide-orb-hairline">
              {ticket.contacts.map((c, i) => (
                <li key={i} className="grid grid-cols-[1fr_auto] items-center gap-3 py-2.5 lg:grid-cols-[1fr_1fr_auto] lg:gap-4">
                  <div className="min-w-0 lg:contents">
                    <span className="block truncate orb-body text-orb-ink">{c.name}</span>
                    <span className="block truncate orb-small text-orb-secondary lg:orb-body">{c.contact}</span>
                  </div>
                  <span className="shrink-0 orb-small text-orb-tertiary">{c.date}</span>
                </li>
              ))}
            </ul>
            {onOpenLeads && <Button size="onbBack" className="mt-4 lg:hidden" onClick={onOpenLeads}>Open in Leads &amp; bookings</Button>}
          </>
        )}

        {/* Desktop: the answer composer sits at the bottom. */}
        <div className="mt-6 hidden lg:block">{composer}</div>
      </div>
    </div>
  );
}
