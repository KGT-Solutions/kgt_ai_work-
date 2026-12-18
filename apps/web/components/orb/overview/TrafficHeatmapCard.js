import { useMemo, useRef, useState } from 'react';
import { Card, Segmented } from '..';
import { useSession } from '../../shell/DashboardShell';
import { useTraffic } from '../queries';

// "When visitors talk to Orb" — a weekday × hour heatmap of questions plus the
// facts owners actually read (busiest time / busiest day / after-hours share)
// and a by-hour histogram. Same data and pattern as the dashboard's TrafficCard,
// but built as a minimalist CSS grid (no chart library) in the Orb design tokens.
//
// Palette: cells ramp #DEDEDE (few) → #5C5EF2 (many); the single busiest cell is
// outlined in #F2F05C, which is also the hover highlight.
//
// Real data: useTraffic(days, bot) → ws.getTraffic({ days, bot, tz }). The API
// grid is Sunday-first and each cell is { questions, visitors }; the heatmap
// reorders to Monday first (ORDER) and reads `.questions`. The insights row and
// by-hour chart read the raw Sunday-first `insights`/`byHour`/`byDay`/`dayKeys`.

const DAYS = [
  { key: 'mon', label: 'Mon' }, { key: 'tue', label: 'Tue' }, { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' }, { key: 'fri', label: 'Fri' }, { key: 'sat', label: 'Sat' }, { key: 'sun', label: 'Sun' }
];
const LONG = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
// The API grid is Sunday-first; display Monday-first.
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const shortHour = (h) => (h === 0 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`);
const fmtHour = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
const fmtNum = (n) => Number(n || 0).toLocaleString('en-US');
// "2–5 pm" when both ends share am/pm, else "11 am–2 pm".
function fmtWindow({ startHour, endHour }) {
  const a = fmtHour(startHour);
  const b = fmtHour(endHour);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}

// Palette ramp: #DEDEDE → #5C5EF2, with #F2F05C as the peak / hover accent.
const LOW = [222, 222, 222];
const HIGH = [92, 94, 242];
const ACCENT = '#F2F05C';
const lerp = (a, b, t) => Math.round(a + (b - a) * t);
const cellColor = (t) => `rgb(${lerp(LOW[0], HIGH[0], t)}, ${lerp(LOW[1], HIGH[1], t)}, ${lerp(LOW[2], HIGH[2], t)})`;

function HeatLegend() {
  return (
    <div className="flex items-center gap-2 orb-small text-orb-tertiary">
      <span>Fewer</span>
      <span className="h-2 w-16 rounded-full" style={{ background: `linear-gradient(90deg, ${cellColor(0.08)}, ${cellColor(1)})` }} />
      <span>More</span>
    </div>
  );
}

// A weekday row rendered as grid items (label + 24 cells). Fragment so the cells
// stay direct children of the heatmap grid.
function HeatRow({ label, children }) {
  return (
    <>
      <span className="self-center orb-small text-orb-secondary" style={{ fontSize: '11px' }}>{label}</span>
      {children}
    </>
  );
}

// One insight fact — label, headline value, supporting detail.
function Fact({ label, value, detail }) {
  return (
    <div className="rounded-xl border border-orb-hairline px-3.5 py-3">
      <p className="orb-small text-orb-tertiary">{label}</p>
      <p className="mt-0.5 orb-body-strong text-orb-ink">{value}</p>
      {detail && <p className="orb-small text-orb-tertiary">{detail}</p>}
    </div>
  );
}

// Bot filter options, shown only when the tenant deploys both bots.
const BOT_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'support', label: 'Support' },
  { value: 'sales', label: 'Sales' }
];

export default function TrafficHeatmapCard({ days = 7 }) {
  const { tenant } = useSession();
  const both = (tenant?.botPreference || 'both') === 'both';
  const [bot, setBot] = useState('all'); // 'all' | 'support' | 'sales'
  const { data, isLoading, error } = useTraffic(days, bot === 'all' ? null : bot);
  const [hover, setHover] = useState(null); // { d, h, x, y }
  const wrapRef = useRef(null);

  // Reorder the Sunday-first API grid to Monday-first and reduce each cell to its
  // question count — the shape this heatmap renders.
  const grid = useMemo(() => {
    if (!data?.grid) return null;
    return ORDER.map((d) => data.grid[d].map((c) => c.questions));
  }, [data]);

  const max = grid ? Math.max(1, ...grid.flat()) : 1;
  let peak = { d: 0, h: 0, v: -1 };
  if (grid) grid.forEach((row, d) => row.forEach((v, h) => { if (v > peak.v) peak = { d, h, v }; }));
  const hv = hover && grid ? { ...hover, v: grid[hover.d][hover.h] } : null;

  // √ scale so a few busy hours don't wash every other cell out.
  const intensity = (v) => (v <= 0 ? 0 : 0.12 + 0.88 * Math.sqrt(v / max));

  // Cursor position relative to the relative wrapper, so the tooltip can follow it.
  const track = (d, h) => (e) => {
    const r = wrapRef.current?.getBoundingClientRect();
    setHover(r ? { d, h, x: e.clientX - r.left, y: e.clientY - r.top } : { d, h, x: 0, y: 0 });
  };

  // Insights + by-hour series read the RAW Sunday-first API arrays, not the
  // Monday-reordered heatmap `grid`.
  const ins = data?.insights || null;
  const hourMax = data?.byHour ? Math.max(0, ...data.byHour) : 0;

  const botFilter = both ? (
    <Segmented options={BOT_OPTIONS} value={bot} onChange={setBot} ariaLabel="Filter by bot" />
  ) : null;

  return (
    <Card
      title="When visitors talk to Orb"
      headerRight={
        <div className="flex items-center gap-3">
          {botFilter}
          {grid && <HeatLegend />}
        </div>
      }
    >
      <p className="orb-small text-orb-secondary">Questions by weekday and hour — last {days} days.</p>

      {error ? (
        <p className="mt-4 flex h-[220px] items-center justify-center orb-small text-orb-tertiary">{error.message || 'Could not load traffic.'}</p>
      ) : isLoading || !data ? (
        <div className="mt-4 h-[220px] w-full animate-pulse rounded-lg bg-orb-subtle" />
      ) : !data.enough ? (
        <div className="mt-4 rounded-xl border border-dashed border-orb-hairline px-4 py-12 text-center">
          <p className="orb-small-strong text-orb-ink">Not enough traffic yet</p>
          <p className="mt-1 orb-small text-orb-tertiary">
            {fmtNum(data.totals.questions)} of {data.minQuestions} questions so far. The pattern fills in as visitors chat.
          </p>
        </div>
      ) : (
        <>
          {/* Insights — the facts owners actually read. */}
          {ins && (
            <dl className="mt-4 grid gap-3 sm:grid-cols-3">
              <Fact label="Busiest time" value={fmtWindow(ins.peakWindow)} detail={`Peak hour ${fmtHour(ins.peakHour)}`} />
              <Fact label="Busiest day" value={LONG[data.dayKeys[ins.busiestDay]]} detail={`${fmtNum(data.byDay[ins.busiestDay])} questions`} />
              {ins.outsideHours
                ? <Fact label="Outside business hours" value={`${Math.round(ins.outsideHours.share * 100)}%`} detail={`${fmtNum(ins.outsideHours.questions)} questions covered while you were closed`} />
                : <Fact label="Quietest time" value={fmtWindow(ins.quietWindow)} detail="Set business hours to see after-hours share" />}
            </dl>
          )}

          <div ref={wrapRef} className="relative mt-4">
            <div className="overflow-x-auto" onMouseLeave={() => setHover(null)}>
              <div className="min-w-[640px]">
                <div className="grid gap-[3px]" style={{ gridTemplateColumns: '34px repeat(24, minmax(0, 1fr))' }}>
                  {/* Hour axis (top) */}
                  <span />
                  {HOURS.map((h) => (
                    <span key={h} className="text-center text-orb-tertiary" style={{ fontSize: '10px' }}>{h % 3 === 0 ? shortHour(h) : ''}</span>
                  ))}

                  {/* Weekday rows (Monday first) */}
                  {DAYS.map((day, d) => (
                    <HeatRow key={day.key} label={day.label}>
                      {grid[d].map((v, h) => {
                        const isPeak = d === peak.d && h === peak.h;
                        const isHover = hover && hover.d === d && hover.h === h;
                        return (
                          <button
                            key={h}
                            type="button"
                            aria-label={`${LONG[day.key]} ${fmtHour(h)}: ${v} questions`}
                            onMouseEnter={track(d, h)}
                            onMouseMove={track(d, h)}
                            onFocus={track(d, h)}
                            className="h-7 rounded-[3px] border transition"
                            style={{
                              backgroundColor: cellColor(intensity(v)),
                              borderColor: isPeak ? ACCENT : 'transparent',
                              boxShadow: isHover ? `0 0 0 1.5px ${ACCENT}` : 'none'
                            }}
                          />
                        );
                      })}
                    </HeatRow>
                  ))}
                </div>
              </div>
            </div>

            {/* Floating tooltip next to the hovered cell */}
            {hv && (
              <div
                className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-orb-hairline bg-orb-white px-2.5 py-1.5 shadow-orb-pop"
                style={{ left: hv.x, top: hv.y - 10 }}
              >
                <p className="orb-small-strong text-orb-ink">{LONG[DAYS[hv.d].key]} {fmtHour(hv.h)}</p>
                <p className="orb-small text-orb-secondary"><span className="orb-small-strong text-orb-ink">{fmtNum(hv.v)}</span> questions</p>
              </div>
            )}
          </div>

          {/* Questions by hour of day — a 24-bar histogram, peak bar at full opacity. */}
          {data.byHour && (
            <div className="mt-5">
              <p className="mb-2 orb-small text-orb-tertiary">Questions by hour of day</p>
              <div className="flex h-24 items-end gap-[3px]" role="list" aria-label="Questions by hour of day">
                {data.byHour.map((n, h) => (
                  <div
                    key={h}
                    role="listitem"
                    aria-label={`${fmtHour(h)}: ${n} questions`}
                    title={`${fmtHour(h)}: ${fmtNum(n)} questions`}
                    className="flex-1 rounded-t-[2px]"
                    style={{ height: `${hourMax ? Math.max(2, (n / hourMax) * 100) : 2}%`, backgroundColor: cellColor(1), opacity: n === hourMax && n > 0 ? 1 : 0.55 }}
                  />
                ))}
              </div>
              <div className="mt-1 flex gap-[3px]">
                {data.byHour.map((_, h) => (
                  <span key={h} className="flex-1 text-center text-orb-tertiary" style={{ fontSize: '10px' }}>{h % 3 === 0 ? shortHour(h) : ''}</span>
                ))}
              </div>
            </div>
          )}

          <p className="mt-3 orb-small text-orb-tertiary">
            {fmtNum(data.totals.questions)} questions in {fmtNum(data.totals.visitors)} chats · Times shown in {data.timezone}
          </p>
        </>
      )}
    </Card>
  );
}
