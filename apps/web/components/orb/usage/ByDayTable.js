import { cx } from '..';

// "By day" — the seven days in numbers.
//   • desktop: an edge-to-edge 5-column table (Day · Conversations · Spent ·
//     Per conversation · Saved by reuse) with a header row and a bold Total.
//   • mobile: stacked day rows — day + "N conversations · ₹X each" (left),
//     spent + "saved ₹Y" (right). Same data, no column dropped; Total stays bold.
// props: rows [{ day, conversations, spent, per, saved, total? }], footerNote
function DesktopRow({ cells, head, strong }) {
  const textCls = head ? 'orb-small text-orb-tertiary' : strong ? 'orb-body-strong text-orb-ink' : 'orb-body text-orb-ink';
  return (
    <div className={cx('hidden items-center gap-4 px-7 lg:flex', head ? 'bg-orb-subtle py-2.5' : 'border-t border-orb-hairline py-3')}>
      <span className={cx('min-w-0 flex-1', textCls)}>{cells[0]}</span>
      {cells.slice(1).map((c, i) => (
        <span key={i} className={cx('w-[150px] shrink-0 text-right', textCls)}>{c}</span>
      ))}
    </div>
  );
}

function MobileRow({ r }) {
  return (
    <div className="flex items-start justify-between gap-3 border-t border-orb-hairline px-4 py-3 lg:hidden">
      <div className="min-w-0">
        <p className="orb-body-strong text-orb-ink">{r.day}</p>
        <p className="mt-0.5 orb-small text-orb-tertiary">{r.conversations} conversations · {r.per} each</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="orb-body-strong text-orb-ink">{r.spent}</p>
        <p className="mt-0.5 orb-small text-orb-tertiary">saved {r.saved}</p>
      </div>
    </div>
  );
}

export default function ByDayTable({ rows = [], footerNote }) {
  return (
    <div className="overflow-hidden rounded-xl border border-orb-hairline bg-orb-white lg:rounded-2xl">
      <div className="px-4 pb-3 pt-4 lg:px-7 lg:pb-4 lg:pt-6">
        <p className="orb-card-title text-orb-ink">By day</p>
        <p className="mt-0.5 orb-small text-orb-tertiary">The same seven days, in numbers.</p>
      </div>
      {/* Desktop table */}
      <DesktopRow head cells={['Day', 'Conversations', 'Spent', 'Per conversation', 'Saved by reuse']} />
      {rows.map((r) => (
        <DesktopRow key={r.day} strong={r.total} cells={[r.day, r.conversations, r.spent, r.per, r.saved]} />
      ))}
      {/* Mobile stacked rows */}
      {rows.map((r) => <MobileRow key={r.day} r={r} />)}
      {footerNote && (
        <div className="border-t border-orb-hairline px-4 py-3.5 lg:px-7">
          <p className="orb-small text-orb-tertiary">{footerNote}</p>
        </div>
      )}
    </div>
  );
}
