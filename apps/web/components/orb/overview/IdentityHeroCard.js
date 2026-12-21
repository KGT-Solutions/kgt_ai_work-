import Link from 'next/link';
import { Card, Pill, OrbMark, IconArrowRight, cx } from '..';
import { useSession } from '../../shell/DashboardShell';
import { useDocuments, useApiKeys } from '../queries';

// Identity hero — the workspace at a glance: which bots are deployed and whether
// Orb is actually live. "Live" needs the same three signals the dashboard uses
// (Overview.js): the tenant is active, there's at least one document, and at
// least one un-revoked API key. Light-theme translation of the dashboard hero.

// Title follows the tenant's deployed bots (tenant.botPreference).
const TITLE = { support: 'Support bot', sales: 'Sales bot', both: 'Support & Sales bots' };

export default function IdentityHeroCard() {
  const { tenant } = useSession();
  const { data: docs } = useDocuments();
  const { data: keys } = useApiKeys();
  const title = TITLE[tenant.botPreference] || TITLE.both;

  const ready = docs != null && keys != null;
  const liveKeys = (keys || []).filter((k) => !k.revokedAt);
  const live = tenant.active && (docs?.length || 0) > 0 && liveKeys.length > 0;

  return (
    <Card>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <OrbMark size={44} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="orb-card-title text-orb-ink">{title}</h2>
              {ready && (
                <Pill tone={live ? 'tint' : 'neutral'}>{live ? 'Live' : 'Setup incomplete'}</Pill>
              )}
            </div>
            <p className="mt-0.5 orb-small text-orb-secondary">
              {tenant.name}
              {tenant.industryLabel && <> · {tenant.industryLabel}</>}
              {/* {tenant.slug && <> · <span className="orb-code text-orb-tertiary">{tenant.slug}</span></>} */}
            </p>
          </div>
        </div>

        <Link
          href="/testorb"
          className={cx(
            'inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-lg px-3 orb-body-strong transition-colors',
            'border border-orb-stroke bg-orb-white text-orb-ink hover:bg-orb-subtle',
            'focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink'
          )}
        >
          Test the bots
          <IconArrowRight size={16} />
        </Link>
      </div>
    </Card>
  );
}
