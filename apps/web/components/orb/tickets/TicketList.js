import { Pill, cx } from '..';

// Left-pane list for Tickets. Each row: kind + status badges, then the query
// (line 1) and the AI summary (line 2), both truncated to one line; waiting time
// on the right.
// props: header, items [{ id, badges:[{label,tone}], title (query), sub (summary),
//        right (waiting) }], selectedId, onSelect, footerNote
export default function TicketList({ header, items = [], selectedId, onSelect, footerNote, className = '' }) {
  return (
    <div className={cx('flex flex-col', className)}>
      <div className="border-b border-orb-hairline px-5 py-3.5"><p className="orb-small text-orb-secondary">{header}</p></div>
      <ul className="orb-scrollbar flex-1 divide-y divide-orb-hairline overflow-y-auto">
        {items.map((it) => (
          <li key={it.id}>
            <button type="button" onClick={() => onSelect?.(it.id)} className={cx('w-full px-5 py-4 text-left transition-colors', selectedId === it.id ? 'bg-orb-subtle' : 'hover:bg-orb-subtle/60')}>
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 truncate orb-body-strong text-orb-ink">{it.title}</p>
                {it.right && <span className="shrink-0 orb-small-medium text-orb-secondary">{it.right}</span>}
              </div>
              {it.sub && <p className="mt-0.5 truncate orb-small text-orb-secondary">{it.sub}</p>}
              {/* Kind + status badges — bottom-right corner. */}
              {it.badges?.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
                  {it.badges.map((b) => <Pill key={b.label} tone={b.tone}>{b.label}</Pill>)}
                </div>
              )}
            </button>
          </li>
        ))}
      </ul>
      {footerNote && <div className="border-t border-orb-hairline px-5 py-3.5"><p className="orb-small text-orb-tertiary">{footerNote}</p></div>}
    </div>
  );
}
