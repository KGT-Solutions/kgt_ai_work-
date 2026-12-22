import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Toast } from '..';
import { QK, useHubspotStatus } from '../queries';
import { Activity } from './util';

// HubSpot CRM — drawer panel (Orb translation of workspace/HubspotIntegration).
// Mirrors leads into HubSpot as Contacts; status changes sync both ways. Tokens
// stay server-side; "Connect" redirects to HubSpot's consent screen, the callback
// returns ?hubspot=connected to /integrations (handled by the directory). One CRM
// per workspace, so connect is blocked while Zoho holds the slot.

const OP_LABEL = { 'lead.upsert': 'Contact synced', 'note.attach': 'Note attached', 'webhook.status': 'Status update' };

export default function HubspotPanel({ ws }) {
  const qc = useQueryClient();
  const { data: status, isLoading, refetch } = useHubspotStatus();
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [toast, setToast] = useState(null);

  const connect = async () => {
    setConnecting(true);
    try {
      const r = await ws.connectHubspot();
      if (r?.authUrl) { window.location.href = r.authUrl; return; }
      setToast({ message: 'HubSpot CRM connected.' });
      qc.invalidateQueries({ queryKey: QK.hubspot });
    } catch (e) { setToast({ message: e.message }); setConnecting(false); }
  };

  const disconnect = async () => {
    setDisconnecting(true);
    try { await ws.disconnectHubspot(); setToast({ message: 'HubSpot CRM disconnected.' }); qc.invalidateQueries({ queryKey: QK.hubspot }); }
    catch (e) { setToast({ message: e.message }); } finally { setDisconnecting(false); }
  };

  if (isLoading || !status) return <div className="h-40 animate-pulse rounded-xl bg-orb-subtle" />;

  const connected = !!status.connected;
  const blockedBy = status.blockedBy || null;

  return (
    <div className="flex flex-col gap-5">
      {!status.configured && (
        <div className="rounded-[10px] bg-orb-subtle px-3.5 py-3 orb-small text-orb-secondary">
          HubSpot isn’t set up on this server yet. Ask your KGT administrator to configure the HubSpot OAuth app, then connect from here.
        </div>
      )}
      {status.configured && !connected && blockedBy && (
        <div className="rounded-[10px] bg-orb-subtle px-3.5 py-3 orb-small text-orb-secondary">
          {blockedBy === 'ZOHO' ? 'Zoho' : blockedBy} CRM is connected. A workspace syncs with one CRM at a time — disconnect it to switch to HubSpot.
        </div>
      )}
      {connected && !status.syncEnabled && (
        <div className="rounded-[10px] bg-orb-subtle px-3.5 py-3 orb-small text-orb-secondary">
          Connected. Automatic lead sync is currently turned off platform-wide — inbound status updates still apply, and outbound sync starts as soon as it’s enabled.
        </div>
      )}

      <p className="orb-small text-orb-secondary">
        {connected
          ? `Linked${status.portalId ? ` to HubSpot account ${status.portalId}` : ''}. Tokens are stored encrypted and never shown in the console.`
          : 'You’ll be taken to HubSpot to grant access, then returned here. Tokens are stored encrypted and are never shown in the console.'}
      </p>

      <div>
        {connected ? (
          <Button size="md" variant="secondary" onClick={disconnect} disabled={disconnecting}>
            {disconnecting ? 'Disconnecting…' : 'Disconnect'}
          </Button>
        ) : (
          <Button size="md" variant="primary" onClick={connect} disabled={connecting || !status.configured || !!blockedBy}
            className={connecting || !status.configured || !!blockedBy ? 'opacity-45' : ''}>
            {connecting ? 'Redirecting…' : 'Connect HubSpot CRM'}
          </Button>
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
          <>{OP_LABEL[log.operation] || log.operation}<span className="text-orb-tertiary"> · {log.direction === 'inbound' ? 'from HubSpot' : 'to HubSpot'}</span></>
        )}
      />

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
