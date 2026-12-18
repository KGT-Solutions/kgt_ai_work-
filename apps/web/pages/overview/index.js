import { useState } from 'react';
import Head from 'next/head';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { OverviewHeader, OverviewFooter } from '../../components/orb/overview';
import IdentityHeroCard from '../../components/orb/overview/IdentityHeroCard';
import OverviewStats from '../../components/orb/overview/OverviewStats';
import DeployedReadinessCard from '../../components/orb/overview/DeployedReadinessCard';
import SetupChecklistCard from '../../components/orb/overview/SetupChecklistCard';
import TrafficHeatmapCard from '../../components/orb/overview/TrafficHeatmapCard';
import UserEnquiriesCard from '../../components/orb/overview/UserEnquiriesCard';

// Overview page. Owns only the control state (day range + branch) and composes
// the cards; each card fetches its own data via the shared Overview hooks
// (components/orb/overview/hooks.js). The remaining `DATA` holds the few static
// header/footer strings that aren't API-backed yet.

const DATA = {
  live: 'Live · widget seen 4 min ago',
  // One filter, two options — controls the day range for the tiles + both charts.
  rangeOptions: [
    { value: '7d', label: '7 days' },
    { value: '30d', label: '30 days' }
  ],
  branchOptions: [
    { value: 'all', label: 'All branches' },
    { value: 'pune', label: 'Pune' },
    { value: 'mumbai', label: 'Mumbai' }
  ],
  footer: { conversations: '2,904', perConversation: '₹4.62 per conversation', planUsedPct: 26, planLabel: '26%', dataNote: 'Data stored in India' }
};

export default function OverviewPage() {
  const [range, setRange] = useState('7d');
  const [branch, setBranch] = useState('all');

  // Single source of truth for the day range: the header writes `range`, the
  // stat tiles + both charts read the derived `days`. Each card fetches its own
  // data via the shared Overview hooks (useDailyUsage / useTraffic), so passing
  // `days` is all that's needed — React Query dedupes shared queries.
  const days = range === '30d' ? 30 : 7;

  return (
    <>
      <Head><title>Overview · Orb</title></Head>
      {/* Overview content caps at 1200px (Orb §7 main shell) and centres.
          Mobile: one column, 12px rhythm, and "Needs you" first (DS: action before
          reporting). Desktop: the two-column rows, unchanged. */}
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 lg:gap-7">
          <OverviewHeader
            live={DATA.live}
            rangeValue={range} rangeOptions={DATA.rangeOptions} onRangeChange={(e) => setRange(e.target.value)}
            branchValue={branch} branchOptions={DATA.branchOptions} onBranchChange={(e) => setBranch(e.target.value)}
          />

          {/* Identity hero — which bots are deployed + Live status. */}
          <IdentityHeroCard />

          {/* One row, three sections: (1) the four headline tiles as a 2×2 block
              (Documents · Questions · AI answers · Open tickets), (2) the readiness
              card, (3) the setup card — each card filling its own column. Mobile
              stacks the three sections; desktop lays them out as equal thirds. */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3 lg:gap-7">
            <OverviewStats days={days} />
            <DeployedReadinessCard />
            <SetupChecklistCard />
          </div>

          {/* Questions per day — single line, controlled by the header day range. */}
          <UserEnquiriesCard days={days} />

          {/* Full-width on its own row — the heatmap doesn't share the two columns. */}
          <TrafficHeatmapCard days={days} />

          {/* Footer summary row (conversations · cost · plan · data note)
              commented out; restore by uncommenting. */}
          {/* <OverviewFooter {...DATA.footer} /> */}
      </div>
    </>
  );
}

OverviewPage.getLayout = orbLayout;
