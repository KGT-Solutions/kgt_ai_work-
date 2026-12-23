import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { useQueryClient } from '@tanstack/react-query';
import { Pill, Drawer, Toast, IconChevronRight } from '..';
import { useSession } from '../../shell/DashboardShell';
import { QK, useCrmStatus, useHubspotStatus, useHelpdesk, useSheetsSync, useWebhooks } from '../queries';
import CrmPanel from './CrmPanel';
import HubspotPanel from './HubspotPanel';
import HelpdeskPanel from './HelpdeskPanel';
import SheetsPanel from './SheetsPanel';
import WebhooksPanel from './WebhooksPanel';

// Integrations directory — a short, scannable grid of status tiles grouped by
// purpose. Clicking a tile opens that integration's full form + activity log in
// an Orb Drawer. Tiles and drawers share the same QK.* queries, so a
// connect/disconnect inside the drawer updates the tile the moment it closes.
// This keeps the page to one screen instead of five stacked full-height cards.

const META = {
  crm: { name: 'Zoho CRM', icon: 'zoho', desc: 'Sync leads with Zoho.', width: 540 },
  hubspot: { name: 'HubSpot', icon: 'hubspot', desc: 'Sync leads with HubSpot.', width: 540 },
  helpdesk: { name: 'Helpdesk', icon: 'helpdesk', desc: 'Open a ticket on escalation.', width: 560 },
  sheets: { name: 'Google Sheets', icon: 'sheets', desc: 'Log events to a sheet.', width: 560 },
  webhooks: { name: 'Webhooks', icon: 'webhooks', desc: 'Send events to your systems.', width: 600 }
};

const GROUPS = [
  { label: 'CRM', hint: 'pick one', ids: ['crm', 'hubspot'] },
  { label: 'Helpdesk', ids: ['helpdesk'] },
  { label: 'Send data out', ids: ['sheets', 'webhooks'] }
];

// Each provider's redirect query param → the key to refresh on return.
const RETURN_PARAMS = { crm: QK.crm, hubspot: QK.hubspot, sheets: QK.sheets };

function summarise(id, q) {
  if (q.isLoading || !q.data) return { label: '…', tone: 'neutral' };
  const d = q.data;
  // Brand palette carries the state: Vivid Blue = live/connected, Electric
  // Yellow = "needs you" (connected but paused), neutral = not set up.
  switch (id) {
    case 'crm':
    case 'hubspot':
      // BYOK: status carries status/statusLabel; no server "configured" gate.
      if (d.status === 'needs_attention') return { label: d.statusLabel || 'Needs attention', tone: 'yellow' };
      if (d.connected) return { label: 'Connected', tone: 'blue' };
      if (id === 'hubspot' && d.blockedBy) return { label: 'Zoho in use', tone: 'neutral' };
      return { label: 'Not connected', tone: 'neutral' };
    case 'helpdesk':
      if (d.status === 'needs_attention') return { label: d.statusLabel || 'Needs attention', tone: 'yellow' };
      if (!d.connected) return { label: 'Not connected', tone: 'neutral' };
      return d.isEnabled ? { label: 'Active', tone: 'blue' } : { label: 'Paused', tone: 'yellow' };
    case 'sheets':
      if (d.status === 'needs_attention') return { label: d.statusLabel || 'Needs attention', tone: 'yellow' };
      if (!d.connected) return { label: 'Not connected', tone: 'neutral' };
      return d.enabled ? { label: 'Syncing', tone: 'blue' } : { label: 'Connected', tone: 'blue' };
    case 'webhooks': {
      const active = (d.webhooks || []).filter((h) => h.enabled).length;
      if (!d.webhooks?.length) return { label: 'None yet', tone: 'neutral' };
      return { label: `${active} active`, tone: active ? 'blue' : 'yellow' };
    }
    default:
      return { label: '', tone: 'neutral' };
  }
}

function Tile({ id, status, onOpen }) {
  const m = META[id];
  return (
    <button
      type="button" onClick={() => onOpen(id)}
      className="group flex items-center gap-3 rounded-xl border border-orb-hairline bg-orb-white p-4 text-left transition-colors hover:border-orb-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink lg:rounded-2xl"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-orb-hairline bg-orb-white">
        <img src={`/integrations/${m.icon}.svg`} alt="" width={22} height={22} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate orb-body-strong text-orb-ink">{m.name}</p>
          <Pill tone={status.tone}>{status.label}</Pill>
        </div>
        <p className="mt-0.5 truncate orb-small text-orb-secondary">{m.desc}</p>
      </div>
      <span className="shrink-0 text-orb-tertiary transition-colors group-hover:text-orb-ink"><IconChevronRight size={16} /></span>
    </button>
  );
}

export default function IntegrationsDirectory() {
  const { ws } = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const [openId, setOpenId] = useState(null);
  const [toast, setToast] = useState(null);

  const queries = {
    crm: useCrmStatus(),
    hubspot: useHubspotStatus(),
    helpdesk: useHelpdesk(),
    sheets: useSheetsSync(),
    webhooks: useWebhooks()
  };

  // How many integrations are live (blue-toned) — drives the brand summary badge.
  const ALL_IDS = ['crm', 'hubspot', 'helpdesk', 'sheets', 'webhooks'];
  const liveCount = ALL_IDS.filter((id) => summarise(id, queries[id]).tone === 'blue').length;

  // OAuth callbacks return to /integrations?<provider>=connected|error. Open the
  // matching drawer, refresh its status, toast the outcome, then strip the query.
  useEffect(() => {
    if (!router.isReady) return;
    const entry = Object.keys(RETURN_PARAMS).find((p) => router.query[p]);
    if (!entry) return;
    const result = router.query[entry];
    const reason = router.query.reason;
    if (result === 'connected') {
      setOpenId(entry);
      qc.invalidateQueries({ queryKey: RETURN_PARAMS[entry] });
      setToast({ message: `${META[entry].name} connected.` });
    } else {
      setToast({ message: `Couldn’t connect ${META[entry].name}${reason ? ` (${reason})` : ''}. Please try again.` });
    }
    const q = { ...router.query };
    delete q[entry]; delete q.reason;
    router.replace({ pathname: '/integrations', query: q }, undefined, { shallow: true });
  }, [router.isReady, router.query.crm, router.query.hubspot, router.query.sheets]); // eslint-disable-line react-hooks/exhaustive-deps

  const PANELS = { crm: CrmPanel, hubspot: HubspotPanel, helpdesk: HelpdeskPanel, sheets: SheetsPanel, webhooks: WebhooksPanel };
  const Panel = openId ? PANELS[openId] : null;
  const openMeta = openId ? META[openId] : null;

  return (
    <>
      <div className="flex flex-col gap-6 lg:gap-7">
        <div className="flex items-center gap-2">
          {liveCount > 0 ? (
            <span className="inline-flex h-[22px] items-center rounded-[6px] bg-orb-blue px-2 orb-small-medium text-orb-white">{liveCount} live</span>
          ) : (
            <span className="inline-flex h-[22px] items-center rounded-[6px] bg-orb-subtle px-2 orb-small-medium text-orb-secondary">Nothing connected yet</span>
          )}
          <span className="orb-small text-orb-tertiary">of {ALL_IDS.length} integrations</span>
        </div>
        {GROUPS.map((g) => (
          <div key={g.label}>
            <div className="mb-2 flex items-baseline gap-2 px-1">
              <h2 className="orb-small-medium uppercase tracking-wide text-orb-tertiary">{g.label}</h2>
              {g.hint && <span className="orb-small text-orb-tertiary">· {g.hint}</span>}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {g.ids.map((id) => <Tile key={id} id={id} status={summarise(id, queries[id])} onOpen={setOpenId} />)}
            </div>
          </div>
        ))}
      </div>

      <Drawer open={!!openId} onClose={() => setOpenId(null)} title={openMeta?.name} description={openMeta?.desc} width={openMeta?.width || 540}>
        {Panel && <Panel ws={ws} />}
      </Drawer>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </>
  );
}
