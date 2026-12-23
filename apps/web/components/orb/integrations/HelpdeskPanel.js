import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Checkbox, Segmented, Toast } from '..';
import { QK, useHelpdesk } from '../queries';
import {
  ActivityList, ConnectionSummary, CopyValue, FormError, Notice, RegionSelect, SecretInput, StatusBadge, Steps, TextInput,
  regionConsoleUrl, useFormError
} from './integrationKit';

// Helpdesk — drawer panel, bring-your-own-key (Orb translation of the dashboard
// HelpdeskIntegration). An escalated chat opens a ticket in the company's OWN
// Freshdesk (API key) or Zoho Desk (Self Client: Client ID/Secret + one-time
// code). KGT verifies and stores it encrypted for this company only. One helpdesk
// per workspace — connecting the other REPLACES the current one (confirm first).
// Wired to ws.connectHelpdesk / disconnectHelpdesk / setHelpdeskEnabled; status
// is the shared QK.helpdesk.

const PROVIDERS = { freshdesk: { label: 'Freshdesk' }, zoho_desk: { label: 'Zoho Desk' } };
const BLANK = { freshdeskDomain: '', apiKey: '', clientId: '', clientSecret: '', code: '', orgId: '', departmentId: '' };
const ADVANCED_CODES = new Set(['choose_org', 'org_not_found', 'department_not_found', 'no_department']);

export default function HelpdeskPanel({ ws }) {
  const qc = useQueryClient();
  const { data: status, isLoading } = useHelpdesk();
  const [provider, setProvider] = useState('freshdesk');
  const [region, setRegion] = useState('in');
  const [form, setForm] = useState(BLANK);
  const [formOpen, setFormOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(null); // 'connect' | 'disconnect' | 'toggle'
  const [note, setNote] = useState(null);
  const [activityKey, setActivityKey] = useState(0);
  const [toast, setToast] = useState(null);
  const { error, fail, clear, bad } = useFormError();

  useEffect(() => { if (status?.provider) setProvider(status.provider); }, [status?.provider]);
  useEffect(() => { if (status?.region) setRegion(status.region); }, [status?.region]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const bumpActivity = () => setActivityKey((k) => k + 1);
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
      qc.setQueryData(QK.helpdesk, s);
      resetForm();
      setFormOpen(false);
      setToast({ message: `${PROVIDERS[provider].label} connected${s.accountLabel ? ` to ${s.accountLabel}` : ''}.` });
    } catch (err) {
      fail(err);
      if (ADVANCED_CODES.has(err?.data?.code) || ['orgId', 'departmentId'].includes(err?.data?.field)) setAdvanced(true);
    } finally { setBusy(null); bumpActivity(); }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const r = await ws.disconnectHelpdesk();
      setToast({ message: 'Helpdesk disconnected.' });
      setNote(r?.note || null);
      qc.invalidateQueries({ queryKey: QK.helpdesk });
    } catch (err) { setToast({ message: err.message }); } finally { setBusy(null); bumpActivity(); }
  };

  const toggleEnabled = async (next) => {
    setBusy('toggle');
    try {
      await ws.setHelpdeskEnabled(next);
      qc.invalidateQueries({ queryKey: QK.helpdesk });
      setToast({ message: next ? 'Ticket sending is on.' : 'Ticket sending paused. Your key stays saved.' });
    } catch (err) { setToast({ message: err.message }); } finally { setBusy(null); bumpActivity(); }
  };

  if (isLoading || !status) return <div className="h-40 animate-pulse rounded-xl bg-orb-subtle" />;

  const showForm = !connected || formOpen;
  const consoleUrl = regionConsoleUrl(status, region);
  const ready = provider === 'freshdesk'
    ? form.freshdeskDomain.trim() && form.apiKey.trim()
    : form.clientId.trim() && form.clientSecret.trim() && form.code.trim();
  const link = 'text-orb-blue hover:underline';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <p className="orb-small text-orb-secondary">An escalated chat opens a ticket in your own Freshdesk or Zoho Desk.</p>
        <StatusBadge status={status} />
      </div>

      {note && <Notice>{note}</Notice>}

      <ConnectionSummary status={status} account={status.accountLabel || status.freshdeskDomain}>
        {connected && <p>{PROVIDERS[current]?.label}{status.regionLabel ? ` · ${status.regionLabel}` : ''}</p>}
      </ConnectionSummary>

      {connected && (
        <div className="flex flex-wrap items-center gap-3">
          <Checkbox checked={!!status.isEnabled} onChange={(e) => toggleEnabled(e.target.checked)}>
            <span className="text-orb-ink">{status.isEnabled ? 'Sending tickets' : 'Ticket sending paused'}</span>
          </Checkbox>
          <span className="flex-1" />
          {!formOpen && <Button size="md" variant="secondary" onClick={() => { resetForm(); setFormOpen(true); }}>Change helpdesk or key</Button>}
          <Button size="md" variant="secondary" onClick={disconnect} disabled={!!busy}>{busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}</Button>
        </div>
      )}

      {showForm && (
        <form onSubmit={connect} className="flex flex-col gap-4 rounded-xl border border-orb-hairline bg-orb-subtle/40 p-4">
          <Segmented ariaLabel="Helpdesk" value={provider} onChange={(v) => { setProvider(v); resetForm(); }}
            options={[{ value: 'freshdesk', label: 'Freshdesk' }, { value: 'zoho_desk', label: 'Zoho Desk' }]} />

          {replacing && (
            <Notice tone="warning">
              A workspace uses one helpdesk. Connecting {PROVIDERS[provider].label} <b>replaces {PROVIDERS[current].label}</b> — new tickets go to {PROVIDERS[provider].label} only, and the saved {PROVIDERS[current].label} key is deleted.
              <div className="mt-2">
                <Checkbox checked={confirmReplace} onChange={(e) => setConfirmReplace(e.target.checked)}>
                  <span className="text-orb-ink">I understand, replace {PROVIDERS[current].label}</span>
                </Checkbox>
              </div>
            </Notice>
          )}

          {provider === 'freshdesk' ? (
            <>
              <Steps steps={[
                <>Your Freshdesk address, e.g. <b>yourcompany.freshdesk.com</b>.</>,
                <>Freshdesk → <b>Profile settings → View API key</b> (agent with ticket access).</>,
                <>Paste the key below and <b>Connect</b>.</>
              ]} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Freshdesk address">
                  <TextInput value={form.freshdeskDomain} onChange={set('freshdeskDomain')} placeholder="yourcompany.freshdesk.com" invalid={bad('freshdeskDomain')} disabled={busy === 'connect'} />
                </Field>
                <Field label="API key">
                  <SecretInput value={form.apiKey} onChange={set('apiKey')} placeholder="••••••••" invalid={bad('apiKey')} disabled={busy === 'connect'} />
                </Field>
              </div>
            </>
          ) : (
            <>
              <Field label="Zoho data centre" helper="The one in your Zoho address, e.g. zoho.in means India.">
                <RegionSelect value={region} onChange={(e) => setRegion(e.target.value)}
                  options={status.regionOptions} regions={status.regions} invalid={bad('region')} disabled={busy === 'connect'} />
              </Field>
              <Steps steps={[
                <>In the <a className={link} href={consoleUrl} target="_blank" rel="noreferrer">Zoho API Console</a>, add a <b>Self Client</b> (or reuse your Zoho CRM one).</>,
                <>Copy its <b>Client ID</b> and <b>Client Secret</b> below.</>,
                <><b>Generate Code</b>: paste the scope, pick <b>{status.codeDuration || '10 minutes'}</b>, Create, pick your <b>Desk</b> portal, copy the code.</>,
                <>Paste the code and <b>Connect</b> within {status.codeDuration || '10 minutes'}.</>
              ]} />
              <CopyValue label="Scope (paste into Zoho exactly)" value={status.deskScopeString} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Client ID">
                  <TextInput value={form.clientId} onChange={set('clientId')} placeholder="1000.…" invalid={bad('clientId')} disabled={busy === 'connect'} />
                </Field>
                <Field label="Client Secret">
                  <SecretInput value={form.clientSecret} onChange={set('clientSecret')} placeholder="••••••••" invalid={bad('clientSecret')} disabled={busy === 'connect'} />
                </Field>
              </div>
              <Field label="Code" helper="Works once and only for a few minutes.">
                <SecretInput value={form.code} onChange={set('code')} placeholder="1000.…" invalid={bad('code')} disabled={busy === 'connect'} />
              </Field>
              <button type="button" onClick={() => setAdvanced((a) => !a)} className="self-start orb-small-medium text-orb-tertiary hover:text-orb-ink">
                {advanced ? '▾' : '▸'} Advanced (only if asked)
              </button>
              {advanced && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Organization ID" helper="Only if your Zoho user has several Desk organizations.">
                    <TextInput value={form.orgId} onChange={set('orgId')} placeholder="Optional" invalid={bad('orgId')} disabled={busy === 'connect'} />
                  </Field>
                  <Field label="Department ID" helper="Leave empty for the default department.">
                    <TextInput value={form.departmentId} onChange={set('departmentId')} placeholder="Optional" invalid={bad('departmentId')} disabled={busy === 'connect'} />
                  </Field>
                </div>
              )}
            </>
          )}

          <FormError error={error} />
          <div className="flex gap-2">
            <Button type="submit" size="md" variant="primary" disabled={!ready || !!busy || (replacing && !confirmReplace)}
              className={(!ready || !!busy || (replacing && !confirmReplace)) ? 'opacity-45' : ''}>
              {busy === 'connect' ? 'Connecting…' : replacing ? `Replace with ${PROVIDERS[provider].label}` : connected ? 'Save' : `Connect ${PROVIDERS[provider].label}`}
            </Button>
            {connected && <Button size="md" variant="secondary" onClick={() => { setFormOpen(false); setProvider(current); resetForm(); }}>Cancel</Button>}
          </div>
          <p className="orb-small text-orb-tertiary">Stored encrypted for your workspace only. KGT staff can&apos;t see or change it.</p>
        </form>
      )}

      <div className="border-t border-orb-hairline pt-5">
        <ActivityList ws={ws} integration={current || provider} limit={5} title="Recent helpdesk activity" compact refreshKey={activityKey} />
      </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
