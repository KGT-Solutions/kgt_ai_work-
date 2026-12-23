import { useCallback, useEffect, useState } from 'react';
import { Button, Card, CardHeader, Field, Spinner } from '../ui';
import { useToast } from '../ui/toast';
import {
  ActivityList, ConnectionSummary, CopyValue, FormError, Notice, SecretInput, StatusBadge, Steps, publicUrl, useFormError
} from './integrationKit';

// HubSpot CRM, bring your own key: the company makes a Private App in ITS OWN
// HubSpot account and pastes its access token. KGT checks it with HubSpot,
// stores it encrypted for this company only and never shows it again (only
// the last 4 characters). Captured leads become Contacts; status changes come
// back through the company's own webhook address. One CRM per workspace, so
// Connect is disabled while Zoho CRM holds the slot (blockedBy).

const DOCS = 'https://developers.hubspot.com/docs/api/private-apps';

export default function HubspotIntegration({ ws, onChange, refreshKey }) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(null); // 'connect' | 'disconnect'
  const [activityKey, setActivityKey] = useState(0);
  const [note, setNote] = useState(null); // what Disconnect says to do at HubSpot too
  const { error, fail, clear, bad } = useFormError();

  const load = useCallback(async () => {
    try {
      setStatus(await ws.getHubspotStatus());
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [ws, toast]);
  // refreshKey: another card changed something (e.g. took the one CRM slot).
  useEffect(() => { load(); }, [load, refreshKey]);

  // Local activity reloads after every attempt; the page hears only of successes.
  const changed = () => setActivityKey((k) => k + 1);

  const connect = async (e) => {
    e?.preventDefault();
    setBusy('connect');
    clear();
    setNote(null);
    try {
      const s = await ws.connectHubspot({ token: token.trim() });
      setStatus(s);
      setToken('');
      setFormOpen(false);
      toast.success(`HubSpot connected${s.accountLabel ? ` to ${s.accountLabel}` : ''}.`);
      onChange?.();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
      changed();
    }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const r = await ws.disconnectHubspot();
      toast.success('HubSpot disconnected.');
      onChange?.();
      setNote(r?.note || null);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
      changed();
    }
  };

  if (loading) {
    return <Card className="flex items-center gap-2 p-6 text-sm text-fg-3"><Spinner className="h-4 w-4" />Loading HubSpot…</Card>;
  }

  const connected = !!status?.connected;
  const blockedBy = status?.blockedBy || null;
  const showForm = !connected || formOpen;
  const scopes = status?.requiredScopes || ['crm.objects.contacts.read', 'crm.objects.contacts.write'];
  const webhook = publicUrl(status?.webhookPath);

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="HubSpot CRM"
        description="Captured leads become HubSpot Contacts, with the chat summary as a note. Uses a Private App token from your own HubSpot account."
        icon={<span className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ backgroundColor: '#FF7A59' }}>H</span>}
        action={<StatusBadge status={status} />}
      />

      <div className="space-y-5 p-5 sm:p-6">
        {!connected && blockedBy && (
          <Notice>Zoho CRM is connected. A workspace uses one CRM at a time — disconnect Zoho CRM first to use HubSpot.</Notice>
        )}
        {connected && status?.syncEnabled === false && (
          <Notice>Connected. Sending leads is switched off on this server right now; status changes from HubSpot still apply.</Notice>
        )}

        {note && <Notice>{note}</Notice>}
        <ConnectionSummary status={status} account={status?.accountLabel || (status?.portalId ? `HubSpot account ${status.portalId}` : null)} />

        {connected && (
          <div className="flex flex-wrap gap-2">
            {!formOpen && <Button variant="secondary" onClick={() => { clear(); setFormOpen(true); }}>Replace token</Button>}
            <Button variant="danger" onClick={disconnect} loading={busy === 'disconnect'} disabled={!!busy}>Disconnect</Button>
          </div>
        )}

        {showForm && !blockedBy && (
          <form onSubmit={connect} className="space-y-4 rounded-xl border border-white/[0.07] bg-white/[0.015] p-4">
            <div>
              <p className="mb-2 text-[13px] font-medium text-fg">Set up in HubSpot (about 2 minutes)</p>
              <Steps steps={[
                <>In HubSpot open <b>Settings → Integrations → Private Apps</b> (newer accounts: <b>Development → Legacy apps</b>) and click <b>Create a private app</b>. <a className="text-brand-300 hover:underline" href={DOCS} target="_blank" rel="noreferrer">HubSpot's guide</a></>,
                <>Name it, for example <b>KGT Orb</b>.</>,
                <>On the <b>Scopes</b> tab tick {scopes.map((s, i) => <span key={s}>{i ? ' and ' : ''}<code className="text-brand-100">{s}</code></span>)}.</>,
                <>Click <b>Create app</b>, then on the <b>Auth</b> tab copy the <b>Access token</b> (it starts with <code>pat-</code>).</>,
                'Paste it below and click Connect.'
              ]} />
            </div>
            <Field label="Private App access token" htmlFor="hs-token" hint="Stored encrypted. After connecting only its last 4 characters are shown.">
              <SecretInput id="hs-token" value={token} onChange={(e) => setToken(e.target.value)} placeholder="pat-na1-…"
                invalid={bad('token')} disabled={busy === 'connect'} />
            </Field>
            <FormError error={error} />
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={busy === 'connect'} disabled={!token.trim() || !!busy}>
                {connected ? 'Save new token' : 'Connect HubSpot'}
              </Button>
              {connected && <Button variant="ghost" onClick={() => { setFormOpen(false); setToken(''); clear(); }}>Cancel</Button>}
            </div>
          </form>
        )}

        {connected && webhook && (
          <div className="space-y-2 border-t border-white/[0.06] pt-5">
            <p className="text-[13px] font-medium text-fg">Optional: bring status changes back from HubSpot</p>
            <Steps steps={[
              <>In the same Private App open the <b>Webhooks</b> tab and set <b>Target URL</b> to the address below.</>,
              <>Create subscriptions for <b>Contact → property change</b> on <code>hs_lead_status</code> and on <code>lifecyclestage</code>.</>
            ]} />
            <CopyValue label="Target URL" value={webhook} secret hint="This address is unique to your workspace and works only for it. Keep it private." />
          </div>
        )}

        <div className="border-t border-white/[0.06] pt-5">
          <ActivityList ws={ws} integration="hubspot" limit={5} title="Recent HubSpot activity" compact refreshKey={activityKey} />
        </div>
      </div>
    </Card>
  );
}
