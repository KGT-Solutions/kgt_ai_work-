import { Pill, Button, Select, cx } from '..';

// Leads & bookings table. props: subtitle, statusValue, statusOptions, onStatus,
// leads [{ id, name, sub, phone, email, askedFor, askedSub, when, whenTime, status:{label,tone} }],
// footerNote, onLoadMore, onOpen
//   • desktop: a 5-column table (Name · Contact · Asked for · When · Status).
//   • mobile: borderless stacked rows (name + status pill, asked-for, contact,
//     when · language · page). The status filter moves up to the page filter row,
//     so it's hidden here on phones. "Load more" becomes a full-width button.
const COLS = 'grid-cols-[minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(0,1.4fr)_120px_110px]';

export default function LeadsTable({ subtitle, statusValue, statusOptions = [], onStatus, leads = [], footerNote, onLoadMore, onOpen }) {
  return (
    <div className="overflow-hidden rounded-none border-0 bg-transparent lg:rounded-2xl lg:border lg:border-orb-hairline lg:bg-orb-white">
      <div className="flex items-center justify-between gap-3 pb-3 lg:px-6 lg:py-4 lg:pb-4">
        <p className="orb-small text-orb-secondary">{subtitle}</p>
        {/* Status filter — desktop only; on mobile it lives in the page filter row */}
        <div className="hidden lg:block">
          <Select ariaLabel="Status filter" value={statusValue} options={statusOptions} onChange={onStatus} />
        </div>
      </div>

      {/* Column header — desktop only */}
      <div className={cx('hidden items-center gap-4 bg-orb-subtle px-6 py-2.5 lg:grid', COLS)}>
        {['Name', 'Contact', 'Asked for', 'When', 'Status'].map((h) => <span key={h} className="orb-heading text-orb-secondary">{h}</span>)}
      </div>

      <ul className="divide-y divide-orb-hairline border-y border-orb-hairline lg:border-y-0">
        {leads.map((l) => (
          <li key={l.id}>
            {/* Mobile row — stacked */}
            <button type="button" onClick={() => onOpen?.(l)} className="flex w-full flex-col gap-1 py-3.5 text-left transition-colors active:bg-orb-subtle/50 lg:hidden">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 flex-1 truncate orb-body-strong text-orb-ink">{l.name}</p>
                <Pill tone={l.status.tone}>{l.status.label}</Pill>
              </div>
              <p className="orb-small text-orb-ink">{l.askedFor} · <span className="text-orb-secondary">{l.askedSub}</span></p>
              <p className="orb-small text-orb-secondary">{l.phone} · {l.email}</p>
              <p className="orb-small text-orb-tertiary">{l.when}, {l.whenTime} · {l.sub}</p>
            </button>

            {/* Desktop row — table grid */}
            <button type="button" onClick={() => onOpen?.(l)} className={cx('hidden w-full items-center gap-4 px-6 py-3.5 text-left transition-colors hover:bg-orb-subtle/50 lg:grid', COLS)}>
              <div className="min-w-0">
                <p className="truncate orb-body-strong text-orb-ink">{l.name}</p>
                <p className="truncate orb-small text-orb-secondary">{l.sub}</p>
              </div>
              <div className="min-w-0">
                <p className="truncate orb-body text-orb-ink">{l.phone}</p>
                <p className="truncate orb-small text-orb-secondary">{l.email}</p>
              </div>
              <div className="min-w-0">
                <p className="truncate orb-body text-orb-ink">{l.askedFor}</p>
                <p className="truncate orb-small text-orb-secondary">{l.askedSub}</p>
              </div>
              <div className="min-w-0">
                <p className="orb-body text-orb-ink">{l.when}</p>
                <p className="orb-small text-orb-tertiary">{l.whenTime}</p>
              </div>
              <div><Pill tone={l.status.tone}>{l.status.label}</Pill></div>
            </button>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between lg:px-6">
        <span className="orb-small text-orb-secondary">{footerNote}</span>
        {onLoadMore && <Button onClick={onLoadMore} className="w-full lg:w-auto">Load more</Button>}
      </div>
    </div>
  );
}
