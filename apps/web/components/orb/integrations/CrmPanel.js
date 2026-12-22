import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Select, Toast } from '..';
import { QK, useCrmStatus } from '../queries';
import { Activity } from './util';

// Zoho CRM — drawer panel (Orb translation of workspace/CrmIntegrations). Connect
// links the tenant's Zoho so captured leads mirror in and status changes mirror
// back. The browser never sees OAuth tokens: "Connect" sends the user to Zoho's
// consent screen (authUrl), the callback returns ?crm=connected to /integrations
// (handled by the directory). Status is the shared QK.crm query.

const REGION_LABELS = {
  in: 'India (.in)', com: 'Global (.com)', eu: 'Europe (.eu)', au: 'Australia (.au)',
  jp: 'Japan (.jp)', ca: 'Canada (.ca)', sa: 'Saudi Arabia (.sa)'
};
const OP_LABEL = { 'lead.upsert': 'Lead synced', 'note.attach': 'Note attached', 'webhook.status': 'Status update' };

export default function CrmPanel({ ws }) {
  const qc = useQueryClient();
  const { data: status, isLoading, refetch } = useCrmStatus();
  const [region, setRegion] = useState('in');
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [toast, setToast] = useState(null);

  useEffect(() => { if (status?.region) setRegion(status.region); }, [status?.region]);

  const connect = async () => {
    setConnecting(true);
    try {
      const r = await ws.connectCrm(region);
      if (r?.authUrl) { window.location.href = r.authUrl; return; } // leave the SPA for Zoho's consent screen
      setToast({ message: 'Zoho CRM connected.' });
      qc.invalidateQueries({ queryKey: QK.crm });
    } catch (e) { setToast({ message: e.message }); } finally { setConnecting(false); }
  };

  const disconnect = async () => {
    setDisconnecting(true);
    try { await ws.disconnectCrm(); setToast({ message: 'Zoho CRM disconnected.' }); qc.invalidateQueries({ queryKey: QK.crm }); }
    catch (e) { setToast({ message: e.message }); } finally { setDisconnecting(false); }
  };

  if (isLoading || !status) return <div className="h-40 animate-pulse rounded-xl bg-orb-subtle" />;

  const connected = !!status.connected;
  const serverManaged = !!status.serverManaged;
  const regions = status.regions?.length ? status.regions : Object.keys(REGION_LABELS);
  const regionLocked = connected || serverManaged;

  return (
    <div className="flex flex-col gap-5">
      {!status.configured && (
        <div className="rounded-[10px] bg-orb-subtle px-3.5 py-3 orb-small text-orb-secondary">
          Zoho isn’t set up on this server yet. Ask your KGT administrator to configure the Zoho OAuth app, then connect from here.
        </div>
      )}
      {connected && !status.syncEnabled && (
        <div className="rounded-[10px] bg-orb-subtle px-3.5 py-3 orb-small text-orb-secondary">
          Connected. Automatic lead sync is currently turned off platform-wide — inbound status updates still apply, and outbound sync starts as soon as it’s enabled.
        </div>
      )}

      <Field
        label="Zoho data centre (region)"
        helper={serverManaged
          ? 'Set by your server configuration — the account is linked to this data centre.'
          : 'Match the domain where your Zoho account lives, e.g. zoho.in for Indian accounts.'}>
        <Select fullWidth value={region} onChange={(e) => setRegion(e.target.value)}
          options={regions.map((r) => ({ value: r, label: REGION_LABELS[r] || r }))}
          className={regionLocked ? 'pointer-events-none opacity-60' : ''} />
      </Field>

      <div>
        {connected ? (
          <Button size="md" variant="secondary" onClick={disconnect} disabled={disconnecting}>
            {disconnecting ? 'Disconnecting…' : 'Disconnect'}
          </Button>
        ) : (
          <Button size="md" variant="primary" onClick={connect} disabled={connecting || !status.configured}
            className={connecting || !status.configured ? 'opacity-45' : ''}>
            {connecting ? 'Redirecting…' : 'Connect Zoho CRM'}
          </Button>
        )}
        {!connected && (
          <p className="mt-3 orb-small text-orb-secondary">
            {serverManaged
              ? 'This server has Zoho credentials ready — connecting links your workspace in one click. Tokens are stored encrypted and never shown in the console.'
              : 'You’ll be taken to Zoho to grant access, then returned here. Tokens are stored encrypted and are never shown in the console.'}
          </p>
        )}
      </div>

      <Activity
        title="Recent sync activity"
        logs={status.recentLogs || []}
        connected={connected}
        emptyConnected="No syncs yet. Activity appears here as leads are captured and statuses change."
        emptyDisconnected="Connect your account to start syncing leads."
        onRefresh={() => refetch()}
        renderPrimary={(log) => (
          <>{OP_LABEL[log.operation] || log.operation}<span className="text-orb-tertiary"> · {log.direction === 'inbound' ? 'from Zoho' : 'to Zoho'}</span></>
        )}
      />

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
