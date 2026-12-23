import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react';
import { Card, Pill, OrbMark, Toast, IconArrowRight, IconChevronRight, IconCheck, cx } from '..';
import { useSession } from '../../shell/DashboardShell';
import { useDocuments, useApiKeys } from '../queries';
import { botPreferenceLabel } from '../../../lib/botPreferences';

// Identity hero — the workspace at a glance: which bots are deployed and whether
// Orb is actually live. "Live" needs the same three signals the dashboard uses
// (Overview.js): the tenant is active, there's at least one document, and at
// least one un-revoked API key. The deployed bots are editable here via
// ws.setBotPreference (same as the dashboard Overview) — a reload re-syncs the
// session, since botPreference feeds several cards.

const TITLE = { support: 'Support bot', sales: 'Sales bot', both: 'Support & Sales bots' };
const PREF_OPTIONS = [
  { id: 'support', label: 'Support bot only' },
  { id: 'sales', label: 'Sales bot only' },
  { id: 'both', label: 'Support & Sales bots' }
];

export default function IdentityHeroCard() {
  const { tenant, ws } = useSession();
  const router = useRouter();
  const { data: docs } = useDocuments();
  const { data: keys } = useApiKeys();
  const [pref, setPref] = useState(tenant.botPreference || 'both');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const title = TITLE[pref] || TITLE.both;

  const ready = docs != null && keys != null;
  const liveKeys = (keys || []).filter((k) => !k.revokedAt);
  const live = tenant.active && (docs?.length || 0) > 0 && liveKeys.length > 0;

  // Change which bots are deployed: optimistic title, persist, then reload so the
  // whole console (readiness, counts, etc.) picks up the new preference.
  const change = async (next) => {
    if (next === pref || saving) return;
    const previous = pref;
    setPref(next);
    setSaving(true);
    try {
      await ws.setBotPreference(next);
      setToast({ message: `Now deploying: ${botPreferenceLabel(next)}. Refreshing…` });
      setTimeout(() => router.reload(), 700);
    } catch (e) {
      setPref(previous); setSaving(false); setToast({ message: e.message || 'Could not change the bots.' });
    }
  };

  return (
    <Card>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <OrbMark size={44} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="orb-card-title text-orb-ink">{title}</h2>
              {ready && <Pill tone={live ? 'tint' : 'neutral'}>{live ? 'Live' : 'Setup incomplete'}</Pill>}
              <Menu as="div" className="relative">
                <MenuButton disabled={saving}
                  className={cx('inline-flex h-7 items-center gap-1 rounded-lg border border-orb-stroke bg-orb-white px-2.5 orb-small-medium text-orb-secondary transition-colors hover:text-orb-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink', saving && 'opacity-50')}>
                  {saving ? 'Saving…' : 'Change'}
                  <span className="inline-flex rotate-90"><IconChevronRight size={12} /></span>
                </MenuButton>
                <MenuItems anchor="bottom start" className="z-30 w-56 rounded-[10px] bg-orb-white p-1 shadow-orb-pop [--anchor-gap:4px] focus:outline-none">
                  {PREF_OPTIONS.map((o) => (
                    <MenuItem key={o.id}>
                      <button type="button" onClick={() => change(o.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left orb-body text-orb-ink data-[focus]:bg-orb-subtle">
                        {o.label}
                        {pref === o.id && <span className="text-orb-ink"><IconCheck size={14} /></span>}
                      </button>
                    </MenuItem>
                  ))}
                </MenuItems>
              </Menu>
            </div>
            <p className="mt-0.5 orb-small text-orb-secondary">
              {tenant.name}
              {tenant.industryLabel && <> · {tenant.industryLabel}</>}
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

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </Card>
  );
}
