import { useCallback, useEffect, useState } from 'react';
import { Button, Card, CardHeader, Checkbox, Field, Segmented, Spinner } from '../ui';
import { IconTicket } from '../ui/icons';
import { useToast } from '../ui/toast';
import {
  ActivityList, ConnectionSummary, CopyValue, FormError, Notice, RegionSelect, SecretInput, StatusBadge, Steps, TextInput,
  regionConsoleUrl, useFormError
} from './integrationKit';

// Helpdesk, bring your own key: an escalated chat opens a real ticket in the
// company's OWN Freshdesk (its API key) or Zoho Desk (its own Self Client:
// Client ID, Client Secret and a one-time code). KGT checks the key with the
// provider, stores it encrypted for this company only and never sends it back.
// One helpdesk per workspace: connecting the other one REPLACES the current
// one, so the form asks the company to confirm that first.

const PROVIDERS = {
  freshdesk: { label: 'Freshdesk', color: '#25c16f', letter: 'F' },
  zoho_desk: { label: 'Zoho Desk', color: '#E42527', letter: 'Z' }
};
const BLANK = { freshdeskDomain: '', apiKey: '', clientId: '', clientSecret: '', code: '', orgId: '', departmentId: '' };
const ADVANCED_CODES = new Set(['choose_org', 'org_not_found', 'department_not_found', 'no_department']);

export default function HelpdeskIntegration({ ws, onChange }) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState('freshdesk');
  const [region, setRegion] = useState('in');
  const [form, setForm] = useState(BLANK);
  const [formOpen, setFormOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(null); // 'connect' | 'disconnect' | 'toggle'
  const [note, setNote] = useState(null);
  const [activityKey, setActivityKey] = useState(0);
  const { error, fail, clear, bad } = useFormError();

  const load = useCallback(async () => {
    try {
      const s = await ws.getHelpdesk();
      setStatus(s);
      if (s.provider) setProvider(s.provider);
      if (s.region) setRegion(s.region);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  // Local activity reloads after every attempt; the page hears only of successes.
  const changed = () => setActivityKey((k) => k + 1);
  const resetForm = () => { setForm(BLANK); setConfirmReplace(false); setAdvanced(false); clear(); };

  const connected = !!status?.connected;
  const current = connected ? status.provider : null;
  const replacing = !!current && current !== provider;

  const connect = async (e) => {
    e?.preventDefault();
    if (replacing && !confirmReplace) return;
    setBusy('connect');
    clear();
    setNote(null);
    try {
      const payload = provider === 'freshdesk'
        ? { provider, freshdeskDomain: form.freshdeskDomain.trim(), apiKey: form.apiKey.trim() }
        : {
          provider, region, clientId: form.clientId.trim(), clientSecret: form.clientSecret.trim(), code: form.code.trim(),
          ...(form.orgId.trim() ? { orgId: form.orgId.trim() } : {}),
          ...(form.departmentId.trim() ? { departmentId: form.departmentId.trim() } : {})
        };
      const s = await ws.connectHelpdesk(payload);
      setStatus(s);
      resetForm();
      setFormOpen(false);
      toast.success(`${PROVIDERS[provider].label} connected${s.accountLabel ? ` to ${s.accountLabel}` : ''}.`);
      onChange?.();
    } catch (err) {
      fail(err);
      if (ADVANCED_CODES.has(err?.data?.code) || ['orgId', 'departmentId'].includes(err?.data?.field)) setAdvanced(true);
    } finally {
      setBusy(null);
      changed();
    }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const r = await ws.disconnectHelpdesk();
      toast.success('Helpdesk disconnected.');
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

  const toggleEnabled = async (next) => {
    setBusy('toggle');
    try {
      await ws.setHelpdeskEnabled(next);
      await load();
      toast.success(next ? 'Ticket sending is on.' : 'Ticket sending is paused. Your key stays saved.');
      onChange?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
      changed();
    }
  };

  if (loading) {
    return <Card className="flex items-center gap-2 p-6 text-sm text-fg-3"><Spinner className="h-4 w-4" />Loading helpdesk…</Card>;
  }

  const meta = PROVIDERS[current || provider];
  const showForm = !connected || formOpen;
  const consoleUrl = regionConsoleUrl(status, region);
  const ready = provider === 'freshdesk'
    ? form.freshdeskDomain.trim() && form.apiKey.trim()
    : form.clientId.trim() && form.clientSecret.trim() && form.code.trim();

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="Helpdesk"
        description="When the bot hands a visitor to a person, a ticket opens in your own Freshdesk or Zoho Desk."
        icon={connected
          ? <span className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ backgroundColor: meta.color }}>{meta.letter}</span>
          : <IconTicket className="h-4 w-4" />}
        action={<StatusBadge status={status} />}
      />

      <div className="space-y-5 p-5 sm:p-6">
        {note && <Notice>{note}</Notice>}
        <ConnectionSummary status={status} account={status?.accountLabel || status?.freshdeskDomain}>
          {connected && <p>{PROVIDERS[current]?.label}{status.regionLabel ? ` · ${status.regionLabel}` : ''}</p>}
        </ConnectionSummary>

        {connected && (
          <div className="flex flex-wrap items-center gap-3">
            <Checkbox checked={!!status.isEnabled} disabled={busy === 'toggle'} onChange={(e) => toggleEnabled(e.target.checked)}>
              <span className="text-[13px] text-fg-2">{status.isEnabled ? 'Sending tickets' : 'Ticket sending paused'}</span>
            </Checkbox>
            <span className="flex-1" />
            {!formOpen && (
              <Button variant="secondary" onClick={() => { resetForm(); setFormOpen(true); }}>Change helpdesk or key</Button>
            )}
            <Button variant="danger" onClick={disconnect} loading={busy === 'disconnect'} disabled={!!busy}>Disconnect</Button>
          </div>
        )}

        {showForm && (
          <form onSubmit={connect} className="space-y-4 rounded-xl border border-white/[0.07] bg-white/[0.015] p-4">
            <Segmented label="Helpdesk" value={provider}
              onChange={(v) => { setProvider(v); resetForm(); }}
              options={[{ value: 'freshdesk', label: 'Freshdesk' }, { value: 'zoho_desk', label: 'Zoho Desk' }]} />

            {replacing && (
              <Notice tone="warning">
                A workspace uses one helpdesk. Connecting {PROVIDERS[provider].label} <b>replaces {PROVIDERS[current].label}</b>: new tickets go to {PROVIDERS[provider].label} only, and the saved {PROVIDERS[current].label} key is deleted.
                <div className="mt-2">
                  <Checkbox checked={confirmReplace} onChange={(e) => setConfirmReplace(e.target.checked)}>
                    <span className="text-[12.5px]">I understand, replace {PROVIDERS[current].label}</span>
                  </Checkbox>
                </div>
              </Notice>
            )}

            {provider === 'freshdesk' ? (
              <>
                <Steps steps={[
                  'Enter the address you sign in to Freshdesk with, for example yourcompany.freshdesk.com.',
                  <>In Freshdesk click <b>your profile picture → Profile settings → View API key</b> and copy it. Use an agent with ticket access; an admin is simplest.</>,
                  'Paste the key below and click Connect.'
                ]} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Freshdesk address" htmlFor="hd-domain">
                    <TextInput id="hd-domain" value={form.freshdeskDomain} onChange={set('freshdeskDomain')} placeholder="yourcompany.freshdesk.com"
                      invalid={bad('freshdeskDomain')} disabled={busy === 'connect'} />
                  </Field>
                  <Field label="API key" htmlFor="hd-key">
                    <SecretInput id="hd-key" value={form.apiKey} onChange={set('apiKey')} placeholder="••••••••" invalid={bad('apiKey')} disabled={busy === 'connect'} />
                  </Field>
                </div>
              </>
            ) : (
              <>
                <Field label="Zoho data centre" htmlFor="hd-region" hint="The one in your Zoho address, e.g. zoho.in means India.">
                  <RegionSelect id="hd-region" value={region} onChange={(e) => setRegion(e.target.value)}
                    options={status?.regionOptions} regions={status?.regions} invalid={bad('region')} disabled={busy === 'connect'} />
                </Field>
                <Steps steps={[
                  <>Open the <a className="text-brand-300 hover:underline" href={consoleUrl} target="_blank" rel="noreferrer">Zoho API Console</a> and create a <b>Self Client</b> (or reuse the one you made for Zoho CRM).</>,
                  <>On the <b>Client Secret</b> tab copy the <b>Client ID</b> and <b>Client Secret</b> below.</>,
                  <>On the <b>Generate Code</b> tab paste the scope below, choose <b>{status?.codeDuration || '10 minutes'}</b>, click <b>Create</b>, pick your <b>Desk</b> portal and copy the code.</>,
                  <>Paste the code and click <b>Connect</b> within {status?.codeDuration || '10 minutes'}.</>
                ]} />
                <CopyValue label="Scope (paste into Zoho exactly)" value={status?.deskScopeString} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Client ID" htmlFor="hd-cid">
                    <TextInput id="hd-cid" value={form.clientId} onChange={set('clientId')} placeholder="1000.…" invalid={bad('clientId')} disabled={busy === 'connect'} />
                  </Field>
                  <Field label="Client Secret" htmlFor="hd-secret">
                    <SecretInput id="hd-secret" value={form.clientSecret} onChange={set('clientSecret')} placeholder="••••••••" invalid={bad('clientSecret')} disabled={busy === 'connect'} />
                  </Field>
                </div>
                <Field label="Code" htmlFor="hd-code" hint="Works once and only for a few minutes.">
                  <SecretInput id="hd-code" value={form.code} onChange={set('code')} placeholder="1000.…" invalid={bad('code')} disabled={busy === 'connect'} />
                </Field>
                <button type="button" onClick={() => setAdvanced((a) => !a)} className="text-[12.5px] font-medium text-fg-3 hover:text-fg">
                  {advanced ? '▾' : '▸'} Advanced (only if asked)
                </button>
                {advanced && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Organization ID" htmlFor="hd-org" hint="Needed only if your Zoho user belongs to several Desk organizations.">
                      <TextInput id="hd-org" value={form.orgId} onChange={set('orgId')} placeholder="Optional" invalid={bad('orgId')} disabled={busy === 'connect'} />
                    </Field>
                    <Field label="Department ID" htmlFor="hd-dept" hint="Leave empty to use the default department.">
                      <TextInput id="hd-dept" value={form.departmentId} onChange={set('departmentId')} placeholder="Optional" invalid={bad('departmentId')} disabled={busy === 'connect'} />
                    </Field>
                  </div>
                )}
              </>
            )}

            <FormError error={error} />
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={busy === 'connect'} disabled={!ready || !!busy || (replacing && !confirmReplace)}>
                {replacing ? `Replace with ${PROVIDERS[provider].label}` : connected ? 'Save' : `Connect ${PROVIDERS[provider].label}`}
              </Button>
              {connected && <Button variant="ghost" onClick={() => { setFormOpen(false); setProvider(current); resetForm(); }}>Cancel</Button>}
            </div>
            <p className="text-[12px] text-fg-3">Stored encrypted for your workspace only. KGT staff can't see or change it.</p>
          </form>
        )}

        <div className="border-t border-white/[0.06] pt-5">
          <ActivityList ws={ws} integration={current || provider} limit={5} title="Recent helpdesk activity" compact refreshKey={activityKey} />
        </div>
      </div>
    </Card>
  );
}
