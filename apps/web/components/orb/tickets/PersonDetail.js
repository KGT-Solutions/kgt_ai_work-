import { useState } from 'react';
import { Pill, Button, Textarea, Select, MobileIcon, IconSpark, IconLock } from '..';
import { DOC_CATEGORIES } from '../../../lib/documentCategories';

// Right pane for a ticket: kind/status badges, the full question and AI summary
// (not truncated), how to reach the visitor, and an "Add the answer" composer
// that publishes a knowledge entry + marks the ticket answered (onAnswer).
// On mobile (7B.2) it's a full-screen page with Back.
const CATEGORY_OPTIONS = DOC_CATEGORIES.map((c) => ({ value: c.id, label: c.short }));

function ReachRow({ label, value }) {
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-4 border-b border-orb-hairline py-3 last:border-b-0 lg:grid-cols-[120px_1fr]">
      <span className="orb-small text-orb-secondary">{label}</span>
      <span className="orb-body text-orb-ink">{value}</span>
    </div>
  );
}

export default function PersonDetail({ person, className = '', onBack, onAnswer }) {
  const [answer, setAnswer] = useState('');
  const [category, setCategory] = useState('FAQ');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null); // 'done' | error string
  if (!person) return null;

  const canAnswer = person.status !== 'answered';
  const publish = async () => {
    if (!answer.trim() || saving) return;
    setSaving(true); setResult(null);
    try {
      await onAnswer?.({ answer: answer.trim(), category });
      setResult('done'); setAnswer('');
    } catch (e) {
      setResult(e.message || 'Could not publish the answer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`flex flex-col ${className}`}>
      <div className="flex items-start gap-3 border-b border-orb-hairline px-4 py-4 lg:px-6">
        {/* Back — mobile only (full-screen detail page, 7B.2). */}
        {onBack && (
          <button type="button" onClick={onBack} aria-label="Back" className="-ml-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-orb-ink hover:bg-orb-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink lg:hidden">
            <MobileIcon name="back" size={22} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {person.badges?.map((b) => <Pill key={b.label} tone={b.tone}>{b.label}</Pill>)}
            {person.waiting && <span className="orb-small text-orb-secondary">{person.waiting}</span>}
          </div>
          {/* Full question — not truncated. */}
          <p className="mt-2 orb-card-title text-orb-ink">{person.query}</p>
          {person.meta && <p className="mt-1 orb-small text-orb-secondary">{person.meta}</p>}
          {/* Mobile: the two actions move below as a full-width row. */}
          <div className="mt-3 grid grid-cols-2 gap-2 lg:hidden">
            <Button size="onbBack">Open conversation</Button>
            <Button size="onbBack" variant="primary">Mark as contacted</Button>
          </div>
        </div>
        <div className="hidden shrink-0 gap-2 lg:flex">
          <Button>Open conversation</Button>
          <Button variant="primary">Mark as contacted</Button>
        </div>
      </div>

      <div className="orb-scrollbar flex-1 overflow-y-auto px-4 py-5 lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="orb-body-strong text-orb-ink">How to reach them</p>
          <Button className="hidden lg:inline-flex">Open in Leads &amp; bookings</Button>
        </div>
        <div className="mt-2">
          <ReachRow label="Phone" value={person.reach?.phone} />
          <ReachRow label="Email" value={person.reach?.email} />
        </div>
        <Button size="onbBack" className="mt-4 lg:hidden">Open in Leads &amp; bookings</Button>

        {/* Full AI summary — not truncated. */}
        {person.summary && (
          <div className="mt-5 rounded-xl bg-orb-subtle px-4 py-3">
            <p className="flex items-center gap-1.5 orb-small-strong text-orb-ink"><IconSpark size={14} /> AI summary</p>
            <p className="mt-1.5 orb-small text-orb-secondary">{person.summary}</p>
          </div>
        )}

        {/* Answer composer — publishes a knowledge entry and marks the ticket answered. */}
        <div className="mt-6 rounded-xl border border-orb-hairline p-4 lg:p-5">
          <p className="orb-body-strong text-orb-ink">Add the answer</p>
          <p className="mt-0.5 orb-small text-orb-secondary">Write it once — it&apos;s saved to Knowledge and Orb uses it from the next chat, and this ticket is marked answered.</p>
          {canAnswer ? (
            <>
              <Textarea className="mt-3" rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Write the answer the bot should give…" />
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 orb-small-medium text-orb-secondary">File under</span>
                  <Select value={category} options={CATEGORY_OPTIONS} onChange={(e) => setCategory(e.target.value)} />
                </div>
                <Button variant="primary" size="md" onClick={publish} disabled={saving || !answer.trim()} className="w-full justify-center sm:w-auto">
                  {saving ? 'Publishing…' : 'Publish answer'}
                </Button>
              </div>
              {result === 'done' && <p className="mt-2 orb-small text-orb-secondary">Published — the bots can use it now.</p>}
              {result && result !== 'done' && <p className="mt-2 orb-small text-orb-ink">{result}</p>}
            </>
          ) : (
            <p className="mt-2 orb-small text-orb-secondary">This ticket is already answered.</p>
          )}
        </div>
      </div>

      {person.footer && (
        <div className="flex items-center gap-2 border-t border-orb-hairline px-4 py-3.5 lg:px-6">
          <span className="text-orb-tertiary"><IconLock size={14} /></span>
          <span className="orb-small text-orb-secondary">{person.footer}</span>
        </div>
      )}
    </div>
  );
}
