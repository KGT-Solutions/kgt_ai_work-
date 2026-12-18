import { useState } from 'react';
import Head from 'next/head';
import { useQuery } from '@tanstack/react-query';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { useSession } from '../../components/shell/DashboardShell';
import { Card, Segmented } from '../../components/orb';
import OrbLineChart from '../../components/orb/charts/OrbLineChart';
import { ORB } from '../../components/orb/charts/orbChartTheme';

// Usage page — Orb Console. Mirrors the real-data content of /dashboard/usage
// (ws.getUsage all-time totals + ws.getDailyUsage(days) daily series), restyled
// to the Orb design system. Money is USD, exactly as the API returns it
// (estimatedCostUsd / costUsd). `ws` comes from OrbSessionProvider via
// useSession(); React Query handles the fetch + caching.
//
// Two bots are shown side by side everywhere: Support (blue) and Sales (ink).
// Answers and tokens are separate charts — a chart never shares two y-axes.

const PERIODS = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }];

// Support = Orb blue, Sales = Orb ink (both DS tokens). Identity is never by
// colour alone — each chart carries a dot legend.
const BOTS = [
  { key: 'support', name: 'Support Bot', color: ORB.blue },
  { key: 'sales', name: 'Sales Bot', color: ORB.ink }
];

const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const pct = (r) => `${(Number(r || 0) * 100).toFixed(r > 0 && r < 0.1 ? 1 : 0)}%`;
// Small per-call costs need more than two decimals to be visible at all.
const usd = (n) => {
  const v = Number(n || 0);
  return `$${v === 0 ? '0.00' : v < 1 ? v.toFixed(4) : v.toFixed(2)}`;
};
const fmtDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function Pulse({ className = '' }) {
  return <div className={`animate-pulse rounded bg-orb-subtle ${className}`} />;
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-4" aria-label="Legend">
      {BOTS.map((b) => (
        <li key={b.key} className="flex items-center gap-2 orb-small text-orb-secondary">
          <span className="h-0.5 w-4 rounded-full" style={{ background: b.color }} />{b.name}
        </li>
      ))}
    </ul>
  );
}

// Figure card: a label, a big value, and a supporting caption (DS §3.2).
function Figure({ title, value, caption, loading }) {
  return (
    <Card title={title}>
      {loading ? <Pulse className="mt-1 h-8 w-24" /> : <p className="orb-figure text-orb-ink">{value}</p>}
      {caption && !loading && <p className="mt-2 orb-small text-orb-secondary">{caption}</p>}
    </Card>
  );
}

// All-time per-bot ledger — same columns as the dashboard's "Usage by bot".
function BotTable({ usage, loading }) {
  if (loading || !usage) return <Card title="Usage by bot" subtitle="All-time. Cost is an estimate from list prices, not an invoice."><Pulse className="h-48 w-full" /></Card>;

  const other = usage.byBot.other || {};
  const rows = [
    ...BOTS,
    ...((other.aiAnswers || other.questions || other.conversations)
      ? [{ key: 'other', name: 'Other', note: 'Suggested-question generation, and usage from before per-bot tracking' }]
      : [])
  ];

  return (
    <Card title="Usage by bot" subtitle="All-time. Cost is an estimate from list prices, not an invoice." bodyClassName="overflow-x-auto">
      <table className="w-full min-w-[680px] text-left orb-small">
        <thead className="text-orb-tertiary">
          <tr>
            <th className="pb-2 font-medium">Bot</th>
            <th className="pb-2 text-right font-medium">Conversations</th>
            <th className="pb-2 text-right font-medium">Questions</th>
            <th className="pb-2 text-right font-medium">AI answers</th>
            <th className="pb-2 text-right font-medium">Cached</th>
            <th className="pb-2 text-right font-medium">Prompt tokens</th>
            <th className="pb-2 text-right font-medium">Reply tokens</th>
            <th className="pb-2 text-right font-medium">Tokens / day</th>
            <th className="pb-2 text-right font-medium">Est. cost</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((r) => {
            const b = usage.byBot[r.key] || {};
            return (
              <tr key={r.key} className="border-t border-orb-hairline">
                <td className="py-2.5">
                  <span className="inline-flex items-center gap-2 orb-small-medium text-orb-ink">
                    {r.color && <span className="size-2 shrink-0 rounded-full" style={{ background: r.color }} />}{r.name}
                  </span>
                  {r.note && <p className="orb-small text-orb-tertiary">{r.note}</p>}
                </td>
                <td className="py-2.5 text-right text-orb-secondary">{fmt(b.conversations || 0)}</td>
                <td className="py-2.5 text-right text-orb-secondary">{fmt(b.questions)}</td>
                <td className="py-2.5 text-right text-orb-secondary">{fmt(b.aiAnswers)}</td>
                <td className="py-2.5 text-right text-orb-secondary">{fmt(b.cacheHits)}{b.cacheHits ? <span className="text-orb-tertiary"> · {pct(b.cacheHitRate)}</span> : null}</td>
                <td className="py-2.5 text-right text-orb-secondary">{fmt(b.promptTokens)}</td>
                <td className="py-2.5 text-right text-orb-secondary">{fmt(b.completionTokens)}</td>
                <td className="py-2.5 text-right text-orb-secondary" title="Average over the last 7 days">{fmt(b.tokensPerDay)}</td>
                <td className="py-2.5 text-right text-orb-ink">{usd(b.costUsd)}</td>
              </tr>
            );
          })}
          <tr className="border-t border-orb-lightGrey orb-small-medium text-orb-ink">
            <td className="pt-2.5">Total</td>
            <td className="pt-2.5 text-right">{fmt(usage.conversations)}</td>
            <td className="pt-2.5 text-right">{fmt(usage.questions)}</td>
            <td className="pt-2.5 text-right">{fmt(usage.calls)}</td>
            <td className="pt-2.5 text-right">{fmt(usage.cacheHits)}</td>
            <td className="pt-2.5 text-right">{fmt(usage.promptTokens)}</td>
            <td className="pt-2.5 text-right">{fmt(usage.completionTokens)}</td>
            <td className="pt-2.5 text-right">{fmt(BOTS.reduce((a, r) => a + (usage.byBot[r.key]?.tokensPerDay || 0), 0))}</td>
            <td className="pt-2.5 text-right">{usd(usage.estimatedCostUsd)}</td>
          </tr>
        </tbody>
      </table>
    </Card>
  );
}

// What the answer cache saved — repeat questions answered with no model call.
function CacheCard({ usage, loading }) {
  if (loading || !usage) return <Card title="Answer cache" subtitle="Repeat questions are answered instantly, with no model call and no cost."><Pulse className="h-48 w-full" /></Card>;

  return (
    <Card title="Answer cache" subtitle="Repeat questions are answered instantly, with no model call and no cost.">
      <p className="orb-figure text-orb-ink">{pct(usage.cacheHitRate)}</p>
      <p className="orb-small text-orb-secondary">of AI answers served instantly from cache</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 orb-small">
        {BOTS.map((r) => (
          <div key={r.key}>
            <dt className="text-orb-tertiary">{r.name}</dt>
            <dd className="tabular-nums text-orb-secondary">{pct(usage.byBot[r.key]?.cacheHitRate)} · {fmt(usage.byBot[r.key]?.cacheHits)} hits</dd>
          </div>
        ))}
        <div>
          <dt className="text-orb-tertiary">Tokens saved</dt>
          <dd className="tabular-nums text-orb-secondary">{fmt(usage.savedTokens)}</dd>
        </div>
        <div>
          <dt className="text-orb-tertiary">Cost saved</dt>
          <dd className="tabular-nums text-orb-ink">{usd(usage.savedCostUsd)}</dd>
        </div>
      </dl>
    </Card>
  );
}

function ChartCard({ title, subtitle, loading, data, series }) {
  return (
    <Card title={title} subtitle={subtitle}>
      <div className="mb-3"><Legend /></div>
      {loading ? <Pulse className="h-[240px] w-full" /> : (
        <OrbLineChart data={data} series={series} xKey="label" valueFormatter={fmt} />
      )}
    </Card>
  );
}

export default function UsagePage() {
  const { ws } = useSession();
  const [days, setDays] = useState(30);

  const totalsQ = useQuery({ queryKey: ['orb-usage'], queryFn: () => ws.getUsage() });
  const dailyQ = useQuery({ queryKey: ['orb-usage-daily', days], queryFn: () => ws.getDailyUsage(days) });

  const totals = totalsQ.data;
  const daily = dailyQ.data?.series;
  const dailyLoading = dailyQ.isLoading;

  const sum = (k) => (daily || []).reduce((a, d) => a + (d[k] || 0), 0);
  const periodAnswers = sum('aiAnswers') + sum('cacheHits');

  const answersData = (daily || []).map((d) => ({ label: fmtDay(d.date), support: d.supportAnswers, sales: d.salesAnswers }));
  const tokensData = (daily || []).map((d) => ({ label: fmtDay(d.date), support: d.supportTokens, sales: d.salesTokens }));
  const botSeries = BOTS.map((b) => ({ key: b.key, label: b.name, color: b.color }));

  const err = totalsQ.error || dailyQ.error;

  return (
    <>
      <Head><title>Usage · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 lg:gap-7">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h1 className="orb-page-title text-orb-ink">Usage</h1>
            <p className="mt-1 orb-body text-orb-secondary">
              {totals
                ? `All-time: ${fmt(totals.questions)} questions, ${fmt(totals.calls)} AI answers, ${fmt(totals.promptTokens + totals.completionTokens)} tokens, ${usd(totals.estimatedCostUsd)}.`
                : 'What Orb cost to run, and what it saved you.'}
            </p>
          </div>
          <Segmented ariaLabel="Period" value={days} onChange={setDays} options={PERIODS} />
        </div>

        {err && (
          <div className="rounded-xl border border-orb-hairline bg-orb-subtle px-4 py-3 orb-small text-orb-ink" role="alert">
            {err.message || 'Could not load usage.'}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-7">
          <Figure title="Questions" loading={dailyLoading} value={fmt(sum('questions'))}
            caption={`${fmt(sum('conversations'))} conversations · ${fmt(sum('supportConversations'))} support · ${fmt(sum('salesConversations'))} sales`} />
          <Figure title="AI answers" loading={dailyLoading} value={fmt(sum('aiAnswers'))}
            caption={`${fmt(sum('supportAnswers'))} support · ${fmt(sum('salesAnswers'))} sales`} />
          <Figure title="Served from cache" loading={dailyLoading} value={periodAnswers ? pct(sum('cacheHits') / periodAnswers) : '—'}
            caption={`${fmt(sum('cacheHits'))} instant answers, no model call`} />
          <Figure title="Est. model cost" loading={dailyLoading} value={usd(sum('costUsd'))}
            caption={`${fmt(sum('tickets'))} tickets filed`} />
        </div>

        <BotTable usage={totals} loading={totalsQ.isLoading} />

        <CacheCard usage={totals} loading={totalsQ.isLoading} />

        <ChartCard title="AI answers by bot" loading={dailyLoading} data={answersData} series={botSeries}
          subtitle={`Answers that needed a model call, per day, last ${days} days (UTC). Cached answers aren't included.`} />

        <ChartCard title="Tokens by bot" loading={dailyLoading} data={tokensData} series={botSeries}
          subtitle="Prompt + reply tokens sent to the language model per day." />
      </div>
    </>
  );
}

UsagePage.getLayout = orbLayout;

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * LEGACY MOCK DESIGN — commented out per request (replaced by the real-data,
 * Orb-DS version above). Kept for reference; delete once the new page is signed
 * off. Depended on: Select, UsageFigure, SpendByDayCard, ReusedAnswersCard,
 * PlanCard, ByDayTable from '../../components/orb/usage'. All hardcoded ₹ data
 * with no backend behind it (spend-by-day bar, saved-by-reuse, plan/billing).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * const DATA = {
 *   rangeOptions: [{ value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' }, { value: 'month', label: 'This month' }],
 *   figures: [
 *     { title: 'Spent', value: '₹13,416', caption: '↑ 4.4% on the previous 7 days' },
 *     { title: 'Per conversation', value: '₹4.62', caption: '2,904 conversations' },
 *     { title: 'Per patient enquiry', value: '₹64.50', caption: '↓ ₹8.10 · 208 enquiries' },
 *     { title: 'Saved by reuse', value: '₹3,240', caption: '19% off what you’d have paid' }
 *   ],
 *   spendRange: 'Wed 28 Oct to Tue 3 Nov',
 *   spendByDay: [
 *     { x: 'Wed', value: 1640 }, { x: 'Thu', value: 1790 }, { x: 'Fri', value: 1980 },
 *     { x: 'Sat', value: 2210 }, { x: 'Sun', value: 2120 }, { x: 'Mon', value: 1650 }, { x: 'Tue', value: 2026 }
 *   ],
 *   reusedBody: 'When a visitor asks something Orb answered in the last 24 hours, Orb reuses that answer at no cost. Changing your knowledge clears the saved answers, so nothing out of date is reused.',
 *   plan: { usedPct: 26, usedLabel: '26%' },
 *   byDay: [
 *     { day: 'Wed 28 Oct', conversations: '356', spent: '₹1,640', per: '₹4.61', saved: '₹390' },
 *     { day: 'Thu 29 Oct', conversations: '388', spent: '₹1,790', per: '₹4.61', saved: '₹430' },
 *     { day: 'Fri 30 Oct', conversations: '428', spent: '₹1,980', per: '₹4.63', saved: '₹480' },
 *     { day: 'Sat 31 Oct', conversations: '478', spent: '₹2,210', per: '₹4.62', saved: '₹540' },
 *     { day: 'Sun 1 Nov', conversations: '458', spent: '₹2,120', per: '₹4.63', saved: '₹520' },
 *     { day: 'Mon 2 Nov', conversations: '358', spent: '₹1,650', per: '₹4.61', saved: '₹400' },
 *     { day: 'Tue 3 Nov', conversations: '438', spent: '₹2,026', per: '₹4.63', saved: '₹480' },
 *     { day: 'Total', conversations: '2,904', spent: '₹13,416', per: '₹4.62', saved: '₹3,240', total: true }
 *   ],
 *   byDayFooter: 'Costs are estimates from Orb’s AI usage (38.4 million tokens this week). Your invoice is in Plan & billing.'
 * };
 *
 * export default function UsagePage() {
 *   const [range, setRange] = useState('7d');
 *   return (
 *     <>
 *       <Head><title>Usage · Orb</title></Head>
 *       <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 lg:gap-7">
 *           <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
 *             <div>
 *               <h1 className="orb-page-title text-orb-ink">Usage</h1>
 *               <p className="mt-1 orb-body text-orb-secondary">What Orb cost to run, and what it saved you.</p>
 *             </div>
 *             <Select ariaLabel="Date range" value={range} options={DATA.rangeOptions} onChange={(e) => setRange(e.target.value)} />
 *           </div>
 *           <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-7">
 *             {DATA.figures.map((f) => <UsageFigure key={f.title} {...f} />)}
 *           </div>
 *           <div className="grid grid-cols-1 gap-4 lg:grid-cols-[612fr_480fr] lg:gap-7">
 *             <SpendByDayCard range={DATA.spendRange} data={DATA.spendByDay} />
 *             <div className="flex flex-col gap-4 lg:gap-7">
 *               <ReusedAnswersCard body={DATA.reusedBody} usedPct={DATA.plan.usedPct} usedLabel={DATA.plan.usedLabel} />
 *               <PlanCard className="hidden lg:flex" usedPct={DATA.plan.usedPct} usedLabel={DATA.plan.usedLabel} />
 *             </div>
 *           </div>
 *           <ByDayTable rows={DATA.byDay} footerNote={DATA.byDayFooter} />
 *       </div>
 *     </>
 *   );
 * }
 */
