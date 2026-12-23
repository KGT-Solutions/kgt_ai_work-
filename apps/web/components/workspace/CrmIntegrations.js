import { useCallback, useEffect, useState } from 'react';
import { Button, Card, CardHeader, Field, Spinner } from '../ui';
import { useToast } from '../ui/toast';
import {
  ActivityList, ConnectionSummary, CopyValue, FormError, Notice, RegionSelect, SecretInput, StatusBadge, Steps, TextInput,
  publicUrl, regionConsoleUrl, useFormError
} from './integrationKit';

// Zoho CRM, bring your own key: the company creates a Self Client in ITS OWN
// Zoho API Console and pastes its Client ID, Client Secret and a one-time code.
// KGT exchanges the code with Zoho once, stores the result encrypted for this
// company only and never shows it again. Captured leads become Zoho Leads;
// status changes come back through the company's own webhook address. One CRM
// per workspace, so Connect is disabled while HubSpot holds the slot.

const BLANK = { clientId: '', clientSecret: '', code: '' };

export default function CrmIntegrations({ ws, onChange, refreshKey }) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [region, setRegion] = useState('in');
  const [form, setForm] = useState(BLANK);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const [activityKey, setActivityKey] = useState(0);
  const { error, fail, clear, bad } = useFormError();

  const load = useCallback(async () => {
    try {
      const s = await ws.getCrmStatus();
      setStatus(s);
      if (s.region) setRegion(s.region);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [ws, toast]);
  // refreshKey: another card changed something (e.g. took the one CRM slot).
  useEffect(() => { load(); }, [load, refreshKey]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  // Local activity reloads after every attempt; the page hears only of successes.
  const changed = () => setActivityKey((k) => k + 1);

  const connect = async (e) => {
    e?.preventDefault();
    setBusy('connect');
    clear();
    setNote(null);
    try {
      const s = await ws.connectCrm({ clientId: form.clientId.trim(), clientSecret: form.clientSecret.trim(), code: form.code.trim(), region });
      setStatus(s);
      setForm(BLANK);
      setFormOpen(false);
      toast.success(`Zoho CRM connected${s.accountLabel ? ` to ${s.accountLabel}` : ''}.`);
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
      const r = await ws.disconnectCrm();
      toast.success('Zoho CRM disconnected.');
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
    return <Card className="flex items-center gap-2 p-6 text-sm text-fg-3"><Spinner className="h-4 w-4" />Loading Zoho CRM…</Card>;
  }

  const connected = !!status?.connected;
  const blockedBy = status?.blockedBy || null;
  const showForm = !connected || formOpen;
  const consoleUrl = regionConsoleUrl(status, region);
  const webhook = publicUrl(status?.statusWebhookPath);
  const ready = form.clientId.trim() && form.clientSecret.trim() && form.code.trim();

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="Zoho CRM"
        description="Captured leads become Zoho Leads, and lead status changes in Zoho come back here. Uses a Self Client from your own Zoho account."
        icon={<span className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ backgroundColor: '#E42527' }}>Z</span>}
        action={<StatusBadge status={status} />}
      />

      <div className="space-y-5 p-5 sm:p-6">
        {!connected && blockedBy && (
          <Notice>HubSpot is connected. A workspace uses one CRM at a time — disconnect HubSpot first to use Zoho CRM.</Notice>
        )}
        {connected && status?.syncEnabled === false && (
          <Notice>Connected. Sending leads is switched off on this server right now; status changes from Zoho still apply.</Notice>
        )}
        {note && <Notice>{note}</Notice>}

        <ConnectionSummary status={status}>
          {status?.regionLabel && <p>Data centre: {status.regionLabel}</p>}
        </ConnectionSummary>

        {connected && (
          <div className="flex flex-wrap gap-2">
            {!formOpen && <Button variant="secondary" onClick={() => { clear(); setFormOpen(true); }}>Reconnect with a new code</Button>}
            <Button variant="danger" onClick={disconnect} loading={busy === 'disconnect'} disabled={!!busy}>Disconnect</Button>
          </div>
        )}

        {showForm && !blockedBy && (
          <form onSubmit={connect} className="space-y-4 rounded-xl border border-white/[0.07] bg-white/[0.015] p-4">
            <Field label="Zoho data centre" htmlFor="crm-region" hint="The one in your Zoho address, e.g. zoho.in means India.">
              <RegionSelect id="crm-region" value={region} onChange={(e) => setRegion(e.target.value)}
                options={status?.regionOptions} regions={status?.regions} invalid={bad('region')} disabled={busy === 'connect'} />
            </Field>

            <div>
              <p className="mb-2 text-[13px] font-medium text-fg">Set up in Zoho (about 3 minutes)</p>
              <Steps steps={[
                <>Open the <a className="text-brand-300 hover:underline" href={consoleUrl} target="_blank" rel="noreferrer">Zoho API Console</a>, click <b>Add Client</b> (or <b>Get Started</b>), choose <b>Self Client</b> → <b>Create</b> → <b>OK</b>.</>,
                <>On the <b>Client Secret</b> tab copy the <b>Client ID</b> and <b>Client Secret</b> into the boxes below.</>,
                <>On the <b>Generate Code</b> tab paste the scope below, choose <b>{status?.codeDuration || '10 minutes'}</b>, description <b>KGT Orb</b>, click <b>Create</b>, pick your CRM portal and copy the code.</>,
                <>Paste the code below and click <b>Connect</b> within {status?.codeDuration || '10 minutes'}.</>
              ]} />
            </div>
            <CopyValue label="Scope (paste into Zoho exactly)" value={status?.scopeString} />

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Client ID" htmlFor="crm-cid">
                <TextInput id="crm-cid" value={form.clientId} onChange={set('clientId')} placeholder="1000.…" invalid={bad('clientId')} disabled={busy === 'connect'} />
              </Field>
              <Field label="Client Secret" htmlFor="crm-secret">
                <SecretInput id="crm-secret" value={form.clientSecret} onChange={set('clientSecret')} placeholder="••••••••" invalid={bad('clientSecret')} disabled={busy === 'connect'} />
              </Field>
            </div>
            <Field label="Code" htmlFor="crm-code" hint="Works once and only for a few minutes. If it expires, generate a new one.">
              <SecretInput id="crm-code" value={form.code} onChange={set('code')} placeholder="1000.…" invalid={bad('code')} disabled={busy === 'connect'} />
            </Field>

            <FormError error={error}>
              {(error?.code === 'code_expired' || error?.code === 'no_refresh_token') && (
                <> <a className="font-medium underline" href={consoleUrl} target="_blank" rel="noreferrer">Generate a new code</a>.</>
              )}
            </FormError>
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={busy === 'connect'} disabled={!ready || !!busy}>
                {connected ? 'Reconnect' : 'Connect Zoho CRM'}
              </Button>
              {connected && <Button variant="ghost" onClick={() => { setFormOpen(false); setForm(BLANK); clear(); }}>Cancel</Button>}
            </div>
            <p className="text-[12px] text-fg-3">Stored encrypted for your workspace only. KGT staff can't see or change it.</p>
          </form>
        )}

        {connected && webhook && (
          <div className="space-y-2 border-t border-white/[0.06] pt-5">
            <p className="text-[13px] font-medium text-fg">Optional: bring lead status changes back from Zoho</p>
            <Steps steps={[
              <>In Zoho CRM open <b>Setup → Automation → Actions → Webhooks → Configure Webhook</b>. Method <b>POST</b>, module <b>Leads</b>, URL below.</>,
              <>Body parameters: <code>recordId</code> = Lead Id, <code>status</code> = Lead Status, <code>email</code> = Email.</>,
              <>Add a <b>Workflow Rule</b> on Leads ("when Lead Status is updated") that calls this webhook.</>
            ]} />
            <CopyValue label="Webhook URL" value={webhook} secret hint="Unique to your workspace and works only for it. Keep it private." />
          </div>
        )}

        <div className="border-t border-white/[0.06] pt-5">
          <ActivityList ws={ws} integration="zoho_crm" limit={5} title="Recent Zoho CRM activity" compact refreshKey={activityKey} />
        </div>
      </div>
    </Card>
  );
}
