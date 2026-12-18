import { StatCard } from '..';
import { useDailyUsage, useDocuments, useTickets } from '../queries';

// The four headline tiles under the hero. Documents + Open tickets are current
// totals; Questions + AI answers sum the daily series over the header's day
// range (`days`), so they move with the 7d/30d filter. The daily query is shared
// with the "Questions per day" line (same hook/key → one request).
//
// Renders the four tiles as a self-contained 2×2 grid — this is section one of
// the Overview's top row, sitting beside the readiness and setup cards.

const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const Skel = () => <span className="inline-block h-7 w-16 animate-pulse rounded bg-orb-subtle align-middle" />;

export default function OverviewStats({ days = 7 }) {
  const docsQ = useDocuments();
  const ticketsQ = useTickets();
  const dailyQ = useDailyUsage(days);

  const sum = (k) => (dailyQ.data || []).reduce((a, d) => a + (d[k] || 0), 0);
  const openTickets = (ticketsQ.data || []).filter((t) => t.status === 'open').length;

  const tiles = [
    { title: 'Documents', loading: docsQ.isLoading, value: fmt(docsQ.data?.length) },
    { title: `Questions · ${days}d`, loading: dailyQ.isLoading, value: fmt(sum('questions')) },
    { title: `AI answers · ${days}d`, loading: dailyQ.isLoading, value: fmt(sum('aiAnswers')) },
    { title: 'Open tickets', loading: ticketsQ.isLoading, value: fmt(openTickets) }
  ];

  return (
    <div className="grid grid-cols-2 gap-3 lg:gap-7">
      {tiles.map((t) => (
        <StatCard key={t.title} title={t.title} center expandable={false} value={t.loading ? <Skel /> : t.value} />
      ))}
    </div>
  );
}
