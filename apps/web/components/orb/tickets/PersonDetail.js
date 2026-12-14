import { Pill, Button, ChatMessage, MobileIcon, IconSpark, IconLock } from '..';

// Right pane for the "Asked for a person" tab: contact details, AI summary, the
// last messages, and actions. On mobile (7B.2) it's a full-screen page with Back;
// the header actions move to a full-width row below.
function ReachRow({ label, value }) {
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-4 border-b border-orb-hairline py-3 last:border-b-0 lg:grid-cols-[120px_1fr]">
      <span className="orb-small text-orb-secondary">{label}</span>
      <span className="orb-body text-orb-ink">{value}</span>
    </div>
  );
}

export default function PersonDetail({ person, className = '', onBack }) {
  if (!person) return null;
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
            <span className="orb-card-title text-orb-ink">{person.name}</span>
            {person.waiting && <Pill tone="yellow">{person.waiting}</Pill>}
          </div>
          <p className="mt-1 orb-small text-orb-secondary">{person.meta}</p>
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
          <ReachRow label="Prefers" value={person.reach?.prefers} />
        </div>
        {/* Mobile: Open in Leads & bookings full-width below the reach rows. */}
        <Button size="onbBack" className="mt-4 lg:hidden">Open in Leads &amp; bookings</Button>

        {person.summary && (
          <div className="mt-5 rounded-xl bg-orb-subtle px-4 py-3">
            <p className="flex items-center gap-1.5 orb-small-strong text-orb-ink"><IconSpark size={14} /> AI summary <span className="orb-small text-orb-secondary">· {person.summaryMeta}</span></p>
            <p className="mt-1.5 orb-small text-orb-secondary">{person.summary}</p>
          </div>
        )}

        <p className="mt-6 mb-3 orb-body-strong text-orb-ink">Last messages</p>
        <div className="flex flex-col gap-5">
          {person.messages?.map((m, i) => <ChatMessage key={i} m={m} />)}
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
