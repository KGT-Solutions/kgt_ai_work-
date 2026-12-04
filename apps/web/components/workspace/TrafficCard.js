import { useEffect, useMemo, useState } from 'react';
import { CHART_INK, SERIES } from '../../lib/chartColors';
import { Card, CardHeader, Segmented, Skeleton, cx } from '../ui';

// "When visitors chat": visitor questions by weekday × hour in the company's
// own timezone (GET /usage/traffic, services/trafficInsights.js). A one-hue
// heatmap (darker = busier), questions by hour of day, and the facts most
// owners actually read: the busiest stretch, the busiest day, and how much
// arrives while the team is closed.

const DAY_NAMES = { sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' };
const LONG_DAY = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
// Display Monday first; the API's grid is Sunday first.
const ORDER = [1, 2, 3, 4, 5, 6, 0];

const fmtHour = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
const shortHour = (h) => (h === 0 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`);
function fmtWindow({ startHour, endHour }) {
  const a = fmtHour(startHour);
  const b = fmtHour(endHour);
  // "2–5 PM" when both ends share AM/PM, else "11 AM–2 PM".
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}
const fmtNum = (n) => Number(n).toLocaleString('en-US');
const browserTz = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
};

// Square-root scale so a few busy hours don't wash every other cell out.
const shade = (n, max) => (n <= 0 || max <= 0 ? 0.04 : 0.14 + 0.86 * Math.sqrt(n / max));

export default function TrafficCard({ ws, tenant }) {
  const [days, setDays] = useState(30);
  const [bot, setBot] = useState('all');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [hover, setHover] = useState(null); // { d, h }
  const both = (tenant.botPreference || 'both') === 'both';

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    ws.getTraffic({ days, bot: bot === 'all' ? null : bot, tz: browserTz() })
      .then((r) => { if (live) setData(r); })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [ws, days, bot]);

  const max = useMemo(() => (data ? Math.max(0, ...data.grid.flat().map((c) => c.questions)) : 0), [data]);
  const hourMax = useMemo(() => (data ? Math.max(0, ...data.byHour) : 0), [data]);
  const ins = data?.insights;
  const hovered = hover && data ? { key: data.dayKeys[hover.d], hour: hover.h, ...data.grid[hover.d][hover.h] } : null;

  return (
    <Card>
      <CardHeader
        title="When visitors chat"
        description={`Questions from website visitors by day and hour, last ${days} days.`}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            {both && <Segmented label="Bot" value={bot} onChange={setBot} options={[{ value: 'all', label: 'All' }, { value: 'sales', label: 'Sales' }, { value: 'support', label: 'Support' }]} />}
            <Segmented label="Period" value={days} onChange={setDays} options={[{ value: 7, label: '7d' }, { value: 30, label: '30d' }]} />
          </div>
        )}
      />
      <div className="space-y-5 p-5">
        {error ? <p className="text-sm text-rose-300">{error}</p>
          : !data ? <Skeleton className="h-[260px]" />
            : !data.enough ? (
              <div className="rounded-lg border border-dashed border-white/10 px-4 py-10 text-center">
                <p className="text-sm font-medium text-fg-2">Not enough traffic yet</p>
                <p className="mt-1 text-xs text-fg-3">
                  {fmtNum(data.totals.questions)} of {data.minQuestions} questions so far. The pattern fills in as visitors chat.
                </p>
              </div>
            ) : (
              <>
                <dl className="grid gap-3 sm:grid-cols-3">
                  <Fact label="Busiest time" value={fmtWindow(ins.peakWindow)} detail={`Peak hour ${fmtHour(ins.peakHour)}`} />
                  <Fact label="Busiest day" value={LONG_DAY[data.dayKeys[ins.busiestDay]]} detail={`${fmtNum(data.byDay[ins.busiestDay])} questions`} />
                  {ins.outsideHours
                    ? <Fact label="Outside business hours" value={`${Math.round(ins.outsideHours.share * 100)}%`} detail={`${fmtNum(ins.outsideHours.questions)} questions the bot covered while you were closed`} />
                    : <Fact label="Quietest time" value={fmtWindow(ins.quietWindow)} detail="Set business hours to see after-hours share" />}
                </dl>

                <div className="overflow-x-auto">
                  <div className="min-w-[560px]" onMouseLeave={() => setHover(null)}>
                    <div className="grid gap-[3px]" style={{ gridTemplateColumns: '36px repeat(24, minmax(0, 1fr))' }}>
                      <span />
                      {Array.from({ length: 24 }, (_, h) => (
                        <span key={h} className="text-center text-[10px]" style={{ color: CHART_INK.axis }}>{h % 3 === 0 ? shortHour(h) : ''}</span>
                      ))}
                      {ORDER.map((d) => (
                        <Row key={d} label={DAY_NAMES[data.dayKeys[d]]}>
                          {data.grid[d].map((c, h) => (
                            <span
                              key={h}
                              role="img"
                              aria-label={`${LONG_DAY[data.dayKeys[d]]} ${fmtHour(h)}: ${c.questions} questions, ${c.visitors} chats`}
                              onMouseEnter={() => setHover({ d, h })}
                              className={cx('h-5 rounded-[3px] transition', hover && hover.d === d && hover.h === h && 'ring-1 ring-white/60')}
                              style={{ backgroundColor: SERIES.blue, opacity: shade(c.questions, max) }}
                            />
                          ))}
                        </Row>
                      ))}
                    </div>
                    <p className="mt-2 h-4 text-xs text-fg-2">
                      {hovered
                        ? <>{LONG_DAY[hovered.key]} {fmtHour(hovered.hour)} · <span className="text-fg">{fmtNum(hovered.questions)}</span> questions · {fmtNum(hovered.visitors)} chats</>
                        : <span className="text-fg-3">Hover a cell for its numbers. Darker = busier.</span>}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs font-medium text-fg-3">Questions by hour of day</p>
                  <div className="flex h-24 items-end gap-[3px]" role="list" aria-label="Questions by hour of day">
                    {data.byHour.map((n, h) => (
                      <div key={h} role="listitem" aria-label={`${fmtHour(h)}: ${n} questions`} title={`${fmtHour(h)}: ${fmtNum(n)} questions`}
                        className="flex-1 rounded-t-[2px]"
                        style={{ height: `${hourMax ? Math.max(2, (n / hourMax) * 100) : 2}%`, backgroundColor: SERIES.blue, opacity: n === hourMax ? 1 : 0.55 }} />
                    ))}
                  </div>
                  <div className="mt-1 flex gap-[3px] text-[10px]" style={{ color: CHART_INK.axis }}>
                    {data.byHour.map((_, h) => <span key={h} className="flex-1 text-center">{h % 3 === 0 ? shortHour(h) : ''}</span>)}
                  </div>
                </div>

                <p className="text-xs text-fg-3">
                  {fmtNum(data.totals.questions)} questions in {fmtNum(data.totals.visitors)} chats · Times shown in {data.timezone}
                </p>
              </>
            )}
      </div>
    </Card>
  );
}

function Row({ label, children }) {
  return (
    <>
      <span className="self-center text-[11px]" style={{ color: CHART_INK.label }}>{label}</span>
      {children}
    </>
  );
}

function Fact({ label, value, detail }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3.5 py-3">
      <dt className="text-xs text-fg-3">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold text-fg">{value}</dd>
      <dd className="text-xs text-fg-3">{detail}</dd>
    </div>
  );
}
