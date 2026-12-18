import { useMemo } from 'react';
import { Card } from '..';
import { OrbLineChart, ORB } from '../charts';
import { useDailyUsage } from '../queries';

// "Questions per day" — a single-series line of visitor questions over the
// selected window. The day range (7 / 30) is controlled by the page header and
// passed in via `days`; this card owns no range control of its own.
//
// Real data: useDailyUsage(days) → ws.getDailyUsage(days).series (one zero-filled
// row per UTC day). The same query backs the Questions / AI-answers stat tiles.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// X-axis label: just the day number (e.g. "3"), except the first tick and the
// first day of each new month, which prepend the 3-letter month ("Dec 1").
function dayLabel(iso, prevMonth) {
  const [, m, d] = iso.split('-');
  const month = Number(m) - 1;
  const day = Number(d);
  return month !== prevMonth ? `${MONTHS[month]} ${day}` : `${day}`;
}

const SERIES = [{ key: 'questions', label: 'Questions', color: ORB.ink }];

// Dark yellow (darkened from the palette #F2F05C) so the month-start ticks read
// clearly on white and stand out from the plain day numbers.
const MONTH_TICK = '#8A8400';

const TICK_FONT = 'Inter, system-ui, sans-serif';

// Custom x-axis tick. A month-start label ("Dec 1") renders on two lines — the
// day number on top (normal grey) and the 3-letter month underneath in dark
// yellow + bold. A plain day number renders as a single grey line.
function AxisTick({ x, y, payload }) {
  const m = /^([A-Za-z]{3})\s+(\d+)$/.exec(payload.value);
  if (m) {
    return (
      <g>
        <text x={x} y={y} dy={10} textAnchor="middle" fontSize={12} fontFamily={TICK_FONT} fill={ORB.tertiary}>{m[2]}</text>
        <text x={x} y={y} dy={23} textAnchor="middle" fontSize={11} fontFamily={TICK_FONT} fontWeight={700} fill={MONTH_TICK}>{m[1]}</text>
      </g>
    );
  }
  return (
    <text x={x} y={y} dy={10} textAnchor="middle" fontSize={12} fontFamily={TICK_FONT} fill={ORB.tertiary}>{payload.value}</text>
  );
}

function LegendSwatch({ dashed }) {
  return (
    <svg width="22" height="8" viewBox="0 0 22 8" aria-hidden="true">
      <line x1="0" y1="4" x2="22" y2="4" stroke={dashed ? ORB.stroke : ORB.ink} strokeWidth="2" strokeDasharray={dashed ? '4 3' : undefined} />
    </svg>
  );
}

export default function UserEnquiriesCard({ days = 7 }) {
  const { data: series, isLoading, error } = useDailyUsage(days);

  // Map the daily rows → chart points, building the month-aware x labels in one
  // pass (dayLabel needs the previous row's month).
  const data = useMemo(() => {
    let prevMonth = -1;
    return (series || []).map((d) => {
      const x = dayLabel(d.date, prevMonth);
      prevMonth = Number(d.date.split('-')[1]) - 1;
      return { x, questions: d.questions };
    });
  }, [series]);

  return (
    <Card
      title="Questions per day"
      headerRight={
        <div className="flex items-center gap-4">
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5 orb-small text-orb-secondary">
              <LegendSwatch dashed={s.dashed} />{s.label}
            </span>
          ))}
        </div>
      }
    >
      <p className="orb-small text-orb-secondary">Visitor questions per day — last {days} days.</p>
      <div className="mt-4">
        {error ? (
          <p className="flex h-[240px] items-center justify-center orb-small text-orb-tertiary">{error.message || 'Could not load questions.'}</p>
        ) : isLoading ? (
          <div className="h-[240px] w-full animate-pulse rounded-lg bg-orb-subtle" />
        ) : (
          <OrbLineChart data={data} series={SERIES} xKey="x" height={240} xTick={<AxisTick />} xAxisHeight={46} valueFormatter={(v) => Number(v).toLocaleString('en-US')} />
        )}
      </div>
    </Card>
  );
}
