import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Toast } from '..';
import { QK, useCrmStatus } from '../queries';
import {
  ActivityList, ConnectionSummary, CopyValue, FormError, Notice, RegionSelect, SecretInput, StatusBadge, Steps, TextInput,
  publicUrl, regionConsoleUrl, useFormError
} from './integrationKit';

// Zoho CRM — drawer panel, bring-your-own-key (Orb translation of the dashboard
// CrmIntegrations). The company creates a Self Client in ITS OWN Zoho API Console
// and pastes its Client ID, Client Secret and a one-time Code. KGT exchanges the
// code with Zoho once, stores the result encrypted for this company only and
// never shows it again. Lead status changes come back through the company's own
// webhook address. Wired to ws.connectCrm({ clientId, clientSecret, code, region })
// / disconnectCrm; status is the shared QK.crm query.

const BLANK = { clientId: '', clientSecret: '', code: '' };

export default function CrmPanel({ ws }) {
  const qc = useQueryClient();
  const { data: status, isLoading } = useCrmStatus();
  const [region, setRegion] = useState('in');
  const [form, setForm] = useState(BLANK);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(null); // 'connect' | 'disconnect'
  const [note, setNote] = useState(null);
  const [activityKey, setActivityKey] = useState(0);
  const [toast, setToast] = useState(null);
  const { error, fail, clear, bad } = useFormError();

  useEffect(() => { if (status?.region) setRegion(status.region); }, [status?.region]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const bumpActivity = () => setActivityKey((k) => k + 1);

  const connect = async (e) => {
    e?.preventDefault();
    setBusy('connect');
    clear();
    setNote(null);
    try {
      const s = await ws.connectCrm({ clientId: form.clientId.trim(), clientSecret: form.clientSecret.trim(), code: form.code.trim(), region });
      qc.setQueryData(QK.crm, s); // instant update (tile + drawer share this)
      setForm(BLANK);
      setFormOpen(false);
      setToast({ message: `Zoho CRM connected${s.accountLabel ? ` to ${s.accountLabel}` : ''}.` });
    } catch (err) { fail(err); } finally { setBusy(null); bumpActivity(); }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const r = await ws.disconnectCrm();
      setToast({ message: 'Zoho CRM disconnected.' });
      setNote(r?.note || null);
      qc.invalidateQueries({ queryKey: QK.crm });
    } catch (err) { setToast({ message: err.message }); } finally { setBusy(null); bumpActivity(); }
  };

  if (isLoading || !status) return <div className="h-40 animate-pulse rounded-xl bg-orb-subtle" />;

  const connected = !!status.connected;
  const blockedBy = status.blockedBy || null;
  const showForm = !connected || formOpen;
  const consoleUrl = regionConsoleUrl(status, region);
  const webhook = publicUrl(status.statusWebhookPath);
  const ready = form.clientId.trim() && form.clientSecret.trim() && form.code.trim();
  const link = 'text-orb-blue hover:underline';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <p className="orb-small text-orb-secondary">Uses a Self Client from your own Zoho account.</p>
        <StatusBadge status={status} />
      </div>

      {!connected && blockedBy && (
        <Notice>HubSpot is connected. A workspace uses one CRM at a time — disconnect HubSpot first to use Zoho CRM.</Notice>
      )}
      {connected && status.syncEnabled === false && (
        <Notice>Connected. Sending leads is switched off on this server right now; status changes from Zoho still apply.</Notice>
      )}
      {note && <Notice>{note}</Notice>}

      <ConnectionSummary status={status}>
        {status.regionLabel && <p>Data centre: {status.regionLabel}</p>}
      </ConnectionSummary>

      {connected && (
        <div className="flex flex-wrap gap-2">
          {!formOpen && <Button size="md" variant="secondary" onClick={() => { clear(); setFormOpen(true); }}>Reconnect with a new code</Button>}
          <Button size="md" variant="secondary" onClick={disconnect} disabled={!!busy}>{busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}</Button>
        </div>
      )}

      {showForm && !blockedBy && (
        <form onSubmit={connect} className="flex flex-col gap-4 rounded-xl border border-orb-hairline bg-orb-subtle/40 p-4">
          <Field label="Zoho data centre" helper="The one in your Zoho address, e.g. zoho.in means India.">
            <RegionSelect value={region} onChange={(e) => setRegion(e.target.value)}
              options={status.regionOptions} regions={status.regions} invalid={bad('region')} disabled={busy === 'connect'} />
          </Field>

          <div>
            <p className="mb-2 orb-body-strong text-orb-ink">Set up in Zoho (~3 min)</p>
            <Steps steps={[
              <>In the <a className={link} href={consoleUrl} target="_blank" rel="noreferrer">Zoho API Console</a>, add a <b>Self Client</b>.</>,
              <>Copy its <b>Client ID</b> and <b>Client Secret</b> below.</>,
              <><b>Generate Code</b>: paste the scope, pick <b>{status.codeDuration || '10 minutes'}</b>, Create, copy the code.</>,
              <>Paste the code and <b>Connect</b> within {status.codeDuration || '10 minutes'}.</>
            ]} />
          </div>
          <CopyValue label="Scope (paste into Zoho exactly)" value={status.scopeString} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Client ID">
              <TextInput value={form.clientId} onChange={set('clientId')} placeholder="1000.…" invalid={bad('clientId')} disabled={busy === 'connect'} />
            </Field>
            <Field label="Client Secret">
              <SecretInput value={form.clientSecret} onChange={set('clientSecret')} placeholder="••••••••" invalid={bad('clientSecret')} disabled={busy === 'connect'} />
            </Field>
          </div>
          <Field label="Code" helper="Works once and only for a few minutes. If it expires, generate a new one.">
            <SecretInput value={form.code} onChange={set('code')} placeholder="1000.…" invalid={bad('code')} disabled={busy === 'connect'} />
          </Field>

          <FormError error={error}>
            {(error?.code === 'code_expired' || error?.code === 'no_refresh_token') && (
              <> <a className="underline" href={consoleUrl} target="_blank" rel="noreferrer">Generate a new code</a>.</>
            )}
          </FormError>
          <div className="flex gap-2">
            <Button type="submit" size="md" variant="primary" disabled={!ready || !!busy} className={!ready || !!busy ? 'opacity-45' : ''}>
              {busy === 'connect' ? 'Connecting…' : connected ? 'Reconnect' : 'Connect Zoho CRM'}
            </Button>
            {connected && <Button size="md" variant="secondary" onClick={() => { setFormOpen(false); setForm(BLANK); clear(); }}>Cancel</Button>}
          </div>
          <p className="orb-small text-orb-tertiary">Stored encrypted for your workspace only. KGT staff can&apos;t see or change it.</p>
        </form>
      )}

      {connected && webhook && (
        <div className="flex flex-col gap-2 border-t border-orb-hairline pt-5">
          <p className="orb-body-strong text-orb-ink">Optional: status changes back from Zoho</p>
          <Steps steps={[
            <>Zoho CRM → <b>Setup → Webhooks</b>: <b>POST</b> to the URL below, module <b>Leads</b>.</>,
            <>Body: <code>recordId</code>=Lead Id, <code>status</code>=Lead Status, <code>email</code>=Email.</>,
            <>Add a Leads <b>Workflow Rule</b> (on status change) that calls it.</>
          ]} />
          <CopyValue label="Webhook URL" value={webhook} secret hint="Unique to your workspace and works only for it. Keep it private." />
        </div>
      )}

      <div className="border-t border-orb-hairline pt-5">
        <ActivityList ws={ws} integration="zoho_crm" limit={5} title="Recent Zoho CRM activity" compact refreshKey={activityKey} />
      </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
