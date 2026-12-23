import Link from 'next/link';
import { Card, Pill, ScoreBar, IconArrowRight, cx } from '..';
import { useSession } from '../../shell/DashboardShell';
import { useReadiness } from '../queries';
import { botsFor, DEFAULT_BOT_PREFERENCE } from '../../../lib/botPreferences';

// Overview deployed-bots readiness — a read-only glance. One compact meter per
// bot the tenant actually deploys (tenant.botPreference), no switcher: a single
// bot shows one meter, "both" stacks Support + Sales. For the gap breakdown and
// fixes the viewer goes to the Knowledge page (the CTA below the meters).

const BOT_LABEL = { support: 'Support', sales: 'Sales' };
// Score → status pill, mirroring the Knowledge page bands (≥80 ready / 50–79
// moderate / <50 not ready).
const statusOf = (score) =>
  score >= 80 ? { label: 'Ready', tone: 'tint' }
    : score >= 50 ? { label: 'Moderate', tone: 'yellow' }
      : { label: 'Not ready', tone: 'yellow' };

export default function DeployedReadinessCard({ className = '' }) {
  const { tenant } = useSession();
  const { data, isLoading } = useReadiness();
  const deployed = botsFor(tenant.botPreference || DEFAULT_BOT_PREFERENCE);
  const report = data?.report || null;

  return (
    <Card title="Knowledge readiness" className={cx('h-full', className)}>
      <div className="flex h-full flex-col gap-6">
        {deployed.map((bot) => {
          const botReport = report?.bots?.[bot] || null;
          const score = botReport?.score ?? 0;
          const status = botReport ? statusOf(score) : null;
          return (
            <div key={bot}>
              <div className="flex items-center justify-between gap-3">
                <span className="orb-body-strong text-orb-ink">{BOT_LABEL[bot]}</span>
                <div className="flex items-center gap-2">
                  {status && <Pill tone={status.tone}>{status.label}</Pill>}
                  <span className="orb-body-strong tabular-nums text-orb-ink">
                    {isLoading ? '—' : score}
                  </span>
                </div>
              </div>
              <ScoreBar value={score} max={100} marker={{ at: 80, label: 'Ready 80' }} />
            </div>
          );
        })}

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-orb-hairline pt-4">
          <span className="orb-small text-orb-secondary">
            To improve the answers, add knowledge.
          </span>
          <Link
            href="/knowledge"
            className={cx(
              'inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-lg px-3 orb-body-strong transition-colors',
              'border border-orb-stroke bg-orb-white text-orb-ink hover:bg-orb-subtle',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink'
            )}
          >
            Review in Knowledge
            <IconArrowRight size={16} />
          </Link>
        </div>
      </div>
    </Card>
  );
}
