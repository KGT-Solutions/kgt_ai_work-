import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Toast } from '..';
import { QK, useHubspotStatus } from '../queries';
import {
  ActivityList, ConnectionSummary, CopyValue, FormError, Notice, SecretInput, StatusBadge, Steps, publicUrl, useFormError
} from './integrationKit';

// HubSpot CRM — drawer panel, bring-your-own-key (Orb translation of the dashboard
// HubspotIntegration). The company makes a Private App in ITS OWN HubSpot account
// and pastes its access token. KGT verifies it, stores it encrypted for this
// company only, and shows only the last 4 chars after. Captured leads become
// Contacts; status changes return via the company's own webhook. One CRM per
// workspace — Connect is disabled while Zoho holds the slot. Wired to
// ws.connectHubspot({ token }) / disconnectHubspot; status is the shared QK.hubspot.

const DOCS = 'https://developers.hubspot.com/docs/api/private-apps';

export default function HubspotPanel({ ws }) {
  const qc = useQueryClient();
  const { data: status, isLoading } = useHubspotStatus();
  const [formOpen, setFormOpen] = useState(false);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(null); // 'connect' | 'disconnect'
  const [note, setNote] = useState(null);
  const [activityKey, setActivityKey] = useState(0);
  const [toast, setToast] = useState(null);
  const { error, fail, clear, bad } = useFormError();

  const bumpActivity = () => setActivityKey((k) => k + 1);

  const connect = async (e) => {
    e?.preventDefault();
    setBusy('connect');
    clear();
    setNote(null);
    try {
      const s = await ws.connectHubspot({ token: token.trim() });
      qc.setQueryData(QK.hubspot, s);
      setToken('');
      setFormOpen(false);
      setToast({ message: `HubSpot connected${s.accountLabel ? ` to ${s.accountLabel}` : ''}.` });
    } catch (err) { fail(err); } finally { setBusy(null); bumpActivity(); }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const r = await ws.disconnectHubspot();
      setToast({ message: 'HubSpot disconnected.' });
      setNote(r?.note || null);
      qc.invalidateQueries({ queryKey: QK.hubspot });
    } catch (err) { setToast({ message: err.message }); } finally { setBusy(null); bumpActivity(); }
  };

  if (isLoading || !status) return <div className="h-40 animate-pulse rounded-xl bg-orb-subtle" />;

  const connected = !!status.connected;
  const blockedBy = status.blockedBy || null;
  const showForm = !connected || formOpen;
  const scopes = status.requiredScopes || ['crm.objects.contacts.read', 'crm.objects.contacts.write'];
  const webhook = publicUrl(status.webhookPath);
  const link = 'text-orb-blue hover:underline';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <p className="orb-small text-orb-secondary">Uses a Private App token from your own HubSpot account.</p>
        <StatusBadge status={status} />
      </div>

      {!connected && blockedBy && (
        <Notice>Zoho CRM is connected. A workspace uses one CRM at a time — disconnect Zoho CRM first to use HubSpot.</Notice>
      )}
      {connected && status.syncEnabled === false && (
        <Notice>Connected. Sending leads is switched off on this server right now; status changes from HubSpot still apply.</Notice>
      )}
      {note && <Notice>{note}</Notice>}

      <ConnectionSummary status={status} account={status.accountLabel || (status.portalId ? `HubSpot account ${status.portalId}` : null)} />

      {connected && (
        <div className="flex flex-wrap gap-2">
          {!formOpen && <Button size="md" variant="secondary" onClick={() => { clear(); setFormOpen(true); }}>Replace token</Button>}
          <Button size="md" variant="secondary" onClick={disconnect} disabled={!!busy}>{busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}</Button>
        </div>
      )}

      {showForm && !blockedBy && (
        <form onSubmit={connect} className="flex flex-col gap-4 rounded-xl border border-orb-hairline bg-orb-subtle/40 p-4">
          <div>
            <p className="mb-2 orb-body-strong text-orb-ink">Set up in HubSpot (~2 min)</p>
            <Steps steps={[
              <>HubSpot → <b>Settings → Integrations → Private Apps</b> → <b>Create a private app</b>. <a className={link} href={DOCS} target="_blank" rel="noreferrer">Guide</a></>,
              <>On <b>Scopes</b>, tick {scopes.map((s, i) => <span key={s}>{i ? ' + ' : ''}<code>{s}</code></span>)}.</>,
              <>Create, then <b>Auth</b> tab → copy the <b>Access token</b> (<code>pat-</code>…).</>,
              <>Paste it below and <b>Connect</b>.</>
            ]} />
          </div>
          <Field label="Private App access token" helper="Stored encrypted. Only the last 4 characters are shown after connecting.">
            <SecretInput value={token} onChange={(e) => setToken(e.target.value)} placeholder="pat-na1-…" invalid={bad('token')} disabled={busy === 'connect'} />
          </Field>
          <FormError error={error} />
          <div className="flex gap-2">
            <Button type="submit" size="md" variant="primary" disabled={!token.trim() || !!busy} className={!token.trim() || !!busy ? 'opacity-45' : ''}>
              {busy === 'connect' ? 'Connecting…' : connected ? 'Save new token' : 'Connect HubSpot'}
            </Button>
            {connected && <Button size="md" variant="secondary" onClick={() => { setFormOpen(false); setToken(''); clear(); }}>Cancel</Button>}
          </div>
        </form>
      )}

      {connected && webhook && (
        <div className="flex flex-col gap-2 border-t border-orb-hairline pt-5">
          <p className="orb-body-strong text-orb-ink">Optional: status changes back from HubSpot</p>
          <Steps steps={[
            <>Private App → <b>Webhooks</b> → <b>Target URL</b> = the address below.</>,
            <>Subscribe to <b>Contact → property change</b> on <code>hs_lead_status</code> and <code>lifecyclestage</code>.</>
          ]} />
          <CopyValue label="Target URL" value={webhook} secret hint="Unique to your workspace. Keep it private." />
        </div>
      )}

      <div className="border-t border-orb-hairline pt-5">
        <ActivityList ws={ws} integration="hubspot" limit={5} title="Recent HubSpot activity" compact refreshKey={activityKey} />
      </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
