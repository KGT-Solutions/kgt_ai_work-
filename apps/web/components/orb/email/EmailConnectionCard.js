import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { Card, Pill, Button, Toast, cx } from '..';
import { useSession } from '../../shell/DashboardShell';

// "Connect an email account" — Orb translation of the dashboard EmailConnections
// OAuth half. Connect a Google or Microsoft account for send-only delivery
// (tokens live encrypted on the server, never in the browser). An OAuth
// connection takes precedence over custom SMTP below. Wired to
// ws.getEmailConnection / connectEmail / disconnectEmail; the OAuth callback
// returns to /email?email=connected|error.

const PROVIDERS = [
  { id: 'google', label: 'Google', mark: 'G', color: '#4285F4', note: 'Gmail / Google Workspace' },
  { id: 'microsoft', label: 'Microsoft', mark: 'M', color: '#0078D4', note: 'Outlook / Microsoft 365' }
];
const fmtWhen = (v) => { const d = new Date(v); return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };

export default function EmailConnectionCard() {
  const { ws } = useSession();
  const router = useRouter();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyProvider, setBusyProvider] = useState(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [toast, setToast] = useState(null);

  const load = () => ws.getEmailConnection().then(setStatus).catch((e) => setToast({ message: e.message })).finally(() => setLoading(false));
  useEffect(() => { load(); }, [ws]); // eslint-disable-line react-hooks/exhaustive-deps

  // The OAuth callback redirects back to /email?email=connected|error.
  useEffect(() => {
    if (!router.isReady) return;
    const result = router.query.email;
    if (!result) return;
    if (result === 'connected') { setToast({ message: 'Email account connected. Your bot now sends through it.' }); load(); }
    else setToast({ message: `Couldn’t connect that account${router.query.reason ? ` (${router.query.reason})` : ''}. Please try again.` });
    const q = { ...router.query }; delete q.email; delete q.reason;
    router.replace({ pathname: '/email', query: q }, undefined, { shallow: true });
  }, [router.isReady, router.query.email]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = async (provider) => {
    setBusyProvider(provider);
    try {
      const { authUrl } = await ws.connectEmail(provider);
      if (authUrl) window.location.href = authUrl; // full-page redirect to the consent screen
      else { setToast({ message: 'Could not start the connection.' }); setBusyProvider(null); }
    } catch (e) { setToast({ message: e.message }); setBusyProvider(null); }
  };

  const disconnect = async () => {
    setDisconnecting(true);
    try { setStatus(await ws.disconnectEmail()); setToast({ message: 'Email account disconnected. The platform default (or your SMTP) will be used.' }); }
    catch (e) { setToast({ message: e.message }); } finally { setDisconnecting(false); }
  };

  if (loading || !status) return <Card title="Connect an email account"><div className="h-24 animate-pulse rounded-xl bg-orb-subtle" /></Card>;

  const connected = !!status.connected;
  const connectedProvider = connected ? PROVIDERS.find((p) => p.id === status.provider) : null;

  return (
    <Card
      title="Connect an email account"
      subtitle="Send through your own Google or Microsoft account with a secure, send-only connection. Nothing can read your mail, and your sign-in is never stored in the browser."
      headerRight={connected ? <Pill tone="blue">Connected</Pill> : null}
    >
      {connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg orb-body-strong text-orb-white" style={{ backgroundColor: connectedProvider?.color || '#5C5C5C' }}>{connectedProvider?.mark || '@'}</span>
            <div>
              <p className="orb-body-strong text-orb-ink">{connectedProvider?.label || status.provider} · {status.email || 'connected'}</p>
              <p className="orb-small text-orb-tertiary">Sending as this account{status.connectedAt ? ` · connected ${fmtWhen(status.connectedAt)}` : ''}{status.connectedBy ? ` by ${status.connectedBy}` : ''}.</p>
            </div>
          </div>
          <Button size="md" variant="secondary" onClick={disconnect} disabled={disconnecting}>{disconnecting ? 'Disconnecting…' : 'Disconnect'}</Button>
        </div>
      ) : !status.anyConfigured ? (
        <p className="orb-small text-orb-secondary">
          Google and Microsoft sign-in aren’t set up on this server yet. You can still send from your own mailbox using
          <span className="orb-small-medium text-orb-ink"> custom SMTP</span> below, or your administrator can enable OAuth sign-in.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:max-w-md sm:grid-cols-2">
          {PROVIDERS.map((p) => {
            const configured = status.providers?.[p.id]?.configured;
            return (
              <button key={p.id} type="button" onClick={() => connect(p.id)} disabled={!configured || !!busyProvider}
                className={cx('flex items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                  configured ? 'border-orb-stroke hover:border-orb-ink' : 'cursor-not-allowed border-orb-hairline opacity-50')}>
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg orb-body-strong text-orb-white" style={{ backgroundColor: p.color }}>{p.mark}</span>
                <span className="min-w-0">
                  <span className="block orb-body-strong text-orb-ink">{busyProvider === p.id ? 'Connecting…' : `Connect ${p.label}`}</span>
                  <span className="block truncate orb-small text-orb-tertiary">{configured ? p.note : 'Not enabled on this server'}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </Card>
  );
}
