import { useEffect, useState } from 'react';
import { SERIES } from '../../lib/chartColors';
import TimeSeriesChart from '../charts/TimeSeriesChart';
import { Card, CardHeader, Segmented, Skeleton, cx } from '../ui';
import { useToast } from '../ui/toast';
import { IconBolt, IconShield } from '../ui/icons';

// Usage over time, from /usage/daily, and per-bot totals from /usage.
// Support and Sales are shown side by side everywhere (KGT blue / green, the
// same colors as the Test bots panes). Charts never share two y-axes:
// answers and tokens are separate charts.
// bots: the deployed bots (the client dashboard passes them); omitted — the
// staff console — means both. Totals always count everything.
export default function UsagePanel({ ws, bots = ['support', 'sales'] }) {
  const toast = useToast();
  const [days, setDays] = useState(30);
  const [daily, setDaily] = useState(null);
  const [totals, setTotals] = useState(null);

  useEffect(() => {
    setDaily(null);
    ws.getDailyUsage(days).then((r) => setDaily(r.series)).catch((e) => toast.error(e.message));
  }, [ws, days]);
  useEffect(() => { ws.getUsage().then(setTotals).catch((e) => toast.error(e.message)); }, [ws]);

  const sum = (k) => (daily || []).reduce((a, d) => a + d[k], 0);
  const both = bots.length > 1;
  const split = (key) => (both ? ` · ${fmt(sum(`support${key}`))} support · ${fmt(sum(`sales${key}`))} sales` : '');
  const series = (key) => BOT_ROWS.filter((r) => bots.includes(r.key))
    .map((r) => ({ key: `${r.key}${key}`, label: r.name, color: r.key === 'support' ? SERIES.blue : SERIES.green }));
  const periodAnswers = daily && sum('aiAnswers') + sum('cacheHits');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-2">All-time: {totals ? `${fmt(totals.questions)} questions, ${fmt(totals.calls)} AI answers, ${fmt(totals.promptTokens + totals.completionTokens)} tokens, ${usd(totals.estimatedCostUsd)}` : '…'}</p>
        <Segmented label="Period" value={days} onChange={setDays}
          options={[{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }]} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Questions" value={daily && sum('questions')}
          sub={daily && `${fmt(sum('conversations'))} conversations${split('Conversations')}`} />
        <Stat label="AI answers" value={daily && sum('aiAnswers')} sub={daily && (both ? `${fmt(sum('supportAnswers'))} support · ${fmt(sum('salesAnswers'))} sales` : 'Answers that needed a model call')} />
        <Stat label="Served from cache" value={daily && (periodAnswers ? pct(sum('cacheHits') / periodAnswers) : '—')}
          sub={daily && `${fmt(sum('cacheHits'))} instant answers, no model call`} />
        {/* costUsd covers both bots and platform work (starter FAQs), like the table's Total row. */}
        <Stat label="Est. model cost" value={daily && usd(sum('costUsd'))} sub={daily && (bots.includes('support') ? `${fmt(sum('tickets'))} tickets filed` : 'Estimate from list prices')} />
      </div>

      <BotBreakdown usage={totals} bots={bots} />

      <Card>
        <CardHeader title={both ? 'AI answers by bot' : 'AI answers'} description={`Answers that needed a model call, per day, last ${days} days (UTC). Cached answers aren't included.`} />
        <div className="p-5">
          {daily ? (
            <TimeSeriesChart title="AI answers per day by bot" data={daily}
              series={series('Answers')} />
          ) : <Skeleton className="h-[240px]" />}
        </div>
      </Card>

      <Card>
        <CardHeader title={both ? 'Tokens by bot' : 'Tokens'} description="Prompt + reply tokens sent to the language model per day." />
        <div className="p-5">
          {daily ? (
            <TimeSeriesChart title="Tokens per day by bot" data={daily} height={180}
              series={series('Tokens')} />
          ) : <Skeleton className="h-[200px]" />}
        </div>
      </Card>
    </div>
  );
}

const BOT_ROWS = [
  { key: 'support', name: 'Support Bot', icon: IconShield, tone: 'text-brand-300' },
  { key: 'sales', name: 'Sales Bot', icon: IconBolt, tone: 'text-green-300' }
];

// All-time per-bot ledger plus what the answer cache saved.
function BotBreakdown({ usage, bots }) {
  if (!usage) return <Skeleton className="h-48" />;
  const other = usage.byBot.other;
  const botRows = BOT_ROWS.filter((r) => bots.includes(r.key));
  // The Total row counts everything; a bot that's no longer deployed still
  // shows when it has history, so the rows add up to the total.
  const hidden = BOT_ROWS.filter((r) => !bots.includes(r.key) && (usage.byBot[r.key].questions || usage.byBot[r.key].aiAnswers))
    .map((r) => ({ ...r, note: 'Not deployed now — usage from before the switch' }));
  const rows = [...botRows, ...hidden, ...(other.aiAnswers || other.questions || other.conversations ? [{ key: 'other', name: 'Other', note: 'Suggested-question generation, and conversations/usage from before per-bot tracking' }] : [])];

  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <CardHeader title="Usage by bot" description="All-time. Cost is an estimate from list prices, not an invoice." />
        <div className="overflow-x-auto px-5 pb-5">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs text-fg-3">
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
            <tbody className="divide-y divide-white/[0.05] tabular-nums">
              {rows.map((r) => {
                const b = usage.byBot[r.key];
                const Icon = r.icon;
                return (
                  <tr key={r.key}>
                    <td className="py-2.5">
                      <span className="inline-flex items-center gap-2 font-medium text-fg">
                        {Icon && <Icon className={cx('h-4 w-4', r.tone)} />}{r.name}
                      </span>
                      {r.note && <p className="text-[11px] text-fg-3">{r.note}</p>}
                    </td>
                    <td className="py-2.5 text-right text-fg-2">{fmt(b.conversations || 0)}</td>
                    <td className="py-2.5 text-right text-fg-2">{fmt(b.questions)}</td>
                    <td className="py-2.5 text-right text-fg-2">{fmt(b.aiAnswers)}</td>
                    <td className="py-2.5 text-right text-fg-2">{fmt(b.cacheHits)}{b.cacheHits ? <span className="text-fg-3"> · {pct(b.cacheHitRate)}</span> : null}</td>
                    <td className="py-2.5 text-right text-fg-2">{fmt(b.promptTokens)}</td>
                    <td className="py-2.5 text-right text-fg-2">{fmt(b.completionTokens)}</td>
                    <td className="py-2.5 text-right text-fg-2" title="Average over the last 7 days">{fmt(b.tokensPerDay)}</td>
                    <td className="py-2.5 text-right text-fg">{usd(b.costUsd)}</td>
                  </tr>
                );
              })}
              <tr className="font-medium">
                <td className="pt-2.5 text-fg">Total</td>
                <td className="pt-2.5 text-right text-fg">{fmt(usage.conversations)}</td>
                <td className="pt-2.5 text-right text-fg">{fmt(usage.questions)}</td>
                <td className="pt-2.5 text-right text-fg">{fmt(usage.calls)}</td>
                <td className="pt-2.5 text-right text-fg">{fmt(usage.cacheHits)}</td>
                <td className="pt-2.5 text-right text-fg">{fmt(usage.promptTokens)}</td>
                <td className="pt-2.5 text-right text-fg">{fmt(usage.completionTokens)}</td>
                <td className="pt-2.5 text-right text-fg">{fmt(rows.reduce((a, r) => a + usage.byBot[r.key].tokensPerDay, 0))}</td>
                <td className="pt-2.5 text-right text-fg">{usd(usage.estimatedCostUsd)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardHeader title="Answer cache" description="Repeat questions are answered instantly from memory, with no model call and no cost." />
        <div className="space-y-4 px-5 pb-5">
          <div>
            <p className="text-3xl font-semibold tabular-nums tracking-tight text-fg">{pct(usage.cacheHitRate)}</p>
            <p className="text-xs text-fg-3">of AI answers served instantly from cache</p>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {botRows.map((r) => (
              <div key={r.key}>
                <dt className="text-xs text-fg-3">{r.name}</dt>
                <dd className="tabular-nums text-fg-2">{pct(usage.byBot[r.key].cacheHitRate)} · {fmt(usage.byBot[r.key].cacheHits)} hits</dd>
              </div>
            ))}
            <div>
              <dt className="text-xs text-fg-3">Tokens saved</dt>
              <dd className="tabular-nums text-fg-2">{fmt(usage.savedTokens)}</dd>
            </div>
            <div>
              <dt className="text-xs text-fg-3">Cost saved</dt>
              <dd className="tabular-nums text-emerald-300">{usd(usage.savedCostUsd)}</dd>
            </div>
          </dl>
        </div>
      </Card>
    </div>
  );
}

const fmt = (n) => Number(n || 0).toLocaleString('en-US');
export const pct = (r) => `${(Number(r || 0) * 100).toFixed(r > 0 && r < 0.1 ? 1 : 0)}%`;
// Small per-call costs need more than two decimals to be visible at all.
export const usd = (n) => {
  const v = Number(n || 0);
  return `$${v === 0 ? '0.00' : v < 1 ? v.toFixed(4) : v.toFixed(2)}`;
};

// value: a number (formatted with thousands separators) or a preformatted string.
export function Stat({ label, value, sub }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-fg-3">{label}</p>
      {value === null || value === undefined ? <Skeleton className="mt-2 h-7 w-16" /> : (
        <p className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-fg">{typeof value === 'string' ? value : fmt(value)}</p>
      )}
      {sub && <p className="mt-1 text-xs text-fg-3">{sub}</p>}
    </Card>
  );
}
