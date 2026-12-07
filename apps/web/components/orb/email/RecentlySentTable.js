import { Pill, Button } from '..';

// "Recently sent" — the latest emails and their result.
// props: rows [{ when, to, email, result:{label,tone}, note? }], footerNote, onSeeAll
// Desktop: a 4-column table. Mobile (10A): each row becomes a stacked card — the
// email is the headline, then who it went to, then when; the result pill sits top-right.
const COLS = 'grid-cols-[180px_minmax(0,240px)_minmax(0,1fr)_200px] gap-4';

export default function RecentlySentTable({ rows = [], footerNote, onSeeAll }) {
  return (
    <div className="overflow-hidden rounded-xl border border-orb-hairline bg-orb-white lg:rounded-2xl">
      <div className="px-4 pb-4 pt-5 lg:px-7 lg:pt-6">
        <p className="orb-card-title text-orb-ink">Recently sent</p>
        <p className="mt-0.5 orb-small text-orb-secondary">Check that an email went out, and why one didn’t.</p>
      </div>
      {/* Column headings — desktop table only. */}
      <div className={`hidden ${COLS} bg-orb-subtle px-7 py-2.5 lg:grid`}>
        {['When', 'To', 'Email', 'Result'].map((h) => <span key={h} className="orb-small text-orb-tertiary">{h}</span>)}
      </div>
      <ul>
        {rows.map((r, i) => (
          <li key={i} className={`border-t border-orb-hairline px-4 py-3.5 lg:grid ${COLS} lg:items-center lg:px-7 lg:py-3`}>
            {/* Mobile: stacked row with the pill top-right. */}
            <div className="flex items-start justify-between gap-3 lg:hidden">
              <div className="min-w-0">
                <p className="truncate orb-body-strong text-orb-ink">{r.email}</p>
                <p className="mt-0.5 truncate orb-small text-orb-secondary">{r.to}</p>
                <p className="mt-0.5 orb-small text-orb-tertiary">{r.when}{r.note ? ` · ${r.note}` : ''}</p>
              </div>
              <Pill tone={r.result.tone}>{r.result.label}</Pill>
            </div>
            {/* Desktop: the four cells. */}
            <span className="hidden orb-body text-orb-ink lg:block">{r.when}</span>
            <span className="hidden truncate orb-body text-orb-ink lg:block">{r.to}</span>
            <span className="hidden truncate orb-body text-orb-ink lg:block">{r.email}</span>
            <span className="hidden items-center gap-2 lg:flex">
              <Pill tone={r.result.tone}>{r.result.label}</Pill>
              {r.note && <span className="truncate orb-small text-orb-secondary">{r.note}</span>}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-orb-hairline px-4 py-3.5 lg:px-7">
        <span className="orb-small text-orb-secondary">{footerNote}</span>
        <Button onClick={onSeeAll}>See all</Button>
      </div>
    </div>
  );
}
