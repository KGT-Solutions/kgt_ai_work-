import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Input, Select, Checkbox, Toast } from '..';
import { QK, useHelpdesk } from '../queries';
import { Activity } from './util';

// Helpdesk (Zoho Desk / Freshdesk) — drawer panel (Orb translation of
// workspace/HelpdeskIntegration). When a chat is escalated to a person, open a
// ticket in the tenant's helpdesk automatically. Credential-based (no OAuth
// redirect): the tenant pastes a Freshdesk API key, or a Zoho Desk refresh token
// + org/department. Secrets go straight to the API, which verifies, encrypts and
// never returns them. Status is the shared QK.helpdesk query.

const PROVIDER_META = {
  freshdesk: { label: 'Freshdesk' },
  zoho_desk: { label: 'Zoho Desk' }
};
const REGION_LABELS = {
  in: 'India (.in)', com: 'Global (.com)', eu: 'Europe (.eu)', au: 'Australia (.au)',
  jp: 'Japan (.jp)', ca: 'Canada (.ca)', sa: 'Saudi Arabia (.sa)'
};
const BLANK = { freshdeskDomain: '', apiKey: '', region: 'in', orgId: '', departmentId: '', refreshToken: '' };

export default function HelpdeskPanel({ ws }) {
  const qc = useQueryClient();
  const { data: status, isLoading, refetch } = useHelpdesk();
  const [provider, setProvider] = useState('freshdesk');
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState(''); // 'connect' | 'disconnect' | 'toggle'
  const [toast, setToast] = useState(null);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const refresh = () => qc.invalidateQueries({ queryKey: QK.helpdesk });

  const connect = async () => {
    setBusy('connect');
    try {
      const payload = provider === 'freshdesk'
        ? { provider, freshdeskDomain: form.freshdeskDomain.trim(), apiKey: form.apiKey.trim() }
        : { provider, region: form.region, orgId: form.orgId.trim(), departmentId: form.departmentId.trim(), refreshToken: form.refreshToken.trim() };
      await ws.connectHelpdesk(payload);
      setToast({ message: `${PROVIDER_META[provider].label} connected.` });
      setForm(BLANK);
      refresh();
    } catch (e) { setToast({ message: e.message }); } finally { setBusy(''); }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try { await ws.disconnectHelpdesk(); setToast({ message: 'Helpdesk disconnected.' }); refresh(); }
    catch (e) { setToast({ message: e.message }); } finally { setBusy(''); }
  };

  const toggleEnabled = async (next) => {
    setBusy('toggle');
    try { await ws.setHelpdeskEnabled(next); refresh(); }
    catch (e) { setToast({ message: e.message }); } finally { setBusy(''); }
  };

  if (isLoading || !status) return <div className="h-40 animate-pulse rounded-xl bg-orb-subtle" />;

  const connected = !!status.connected;
  const regions = status.regions?.length ? status.regions : Object.keys(REGION_LABELS);

  return (
    <div className="flex flex-col gap-5">
      {connected ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orb-hairline bg-orb-subtle px-4 py-3">
            <div className="min-w-0 orb-small text-orb-secondary">
              <span className="orb-body-strong text-orb-ink">{PROVIDER_META[status.provider]?.label || status.provider}</span>
              {status.freshdeskDomain && <span> · {status.freshdeskDomain}</span>}
              {status.region && <span> · {REGION_LABELS[status.region] || status.region}</span>}
              {status.orgId && <span> · org {status.orgId}</span>}
            </div>
            <Checkbox checked={!!status.isEnabled} onChange={(e) => toggleEnabled(e.target.checked)}>
              Create tickets on escalation
            </Checkbox>
          </div>
          {!status.isEnabled && (
            <div className="rounded-[10px] bg-orb-subtle px-3.5 py-3 orb-small text-orb-secondary">
              Connected, but ticket creation is paused — escalations won’t open helpdesk tickets until you turn it back on.
            </div>
          )}
          <div><Button size="md" variant="secondary" onClick={disconnect} disabled={!!busy}>Disconnect</Button></div>
        </>
      ) : (
        <>
          <Field label="Helpdesk provider">
            <Select fullWidth value={provider} onChange={(e) => setProvider(e.target.value)}
              options={[{ value: 'freshdesk', label: 'Freshdesk' }, { value: 'zoho_desk', label: 'Zoho Desk' }]} />
          </Field>

          {provider === 'freshdesk' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Freshdesk domain" helper='e.g. "acme" or "acme.freshdesk.com"'>
                <Input value={form.freshdeskDomain} onChange={set('freshdeskDomain')} placeholder="acme.freshdesk.com" autoComplete="off" />
              </Field>
              <Field label="API key" helper="From Freshdesk → Profile settings. Stored encrypted.">
                <Input type="password" autoComplete="off" value={form.apiKey} onChange={set('apiKey')} placeholder="••••••••" />
              </Field>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Data centre (region)" helper="Where your Zoho account lives.">
                <Select fullWidth value={form.region} onChange={set('region')}
                  options={regions.map((r) => ({ value: r, label: REGION_LABELS[r] || r }))} />
              </Field>
              <Field label="Org ID" helper="Zoho Desk → Setup → Developer Space → API.">
                <Input value={form.orgId} onChange={set('orgId')} placeholder="700xxxxxxx" autoComplete="off" />
              </Field>
              <Field label="Department ID" helper="The department new tickets land in.">
                <Input value={form.departmentId} onChange={set('departmentId')} placeholder="18xxxxxxxxxx" autoComplete="off" />
              </Field>
              <Field label="Refresh token" helper="A self-client OAuth refresh token with Desk ticket scope. Stored encrypted.">
                <Input type="password" autoComplete="off" value={form.refreshToken} onChange={set('refreshToken')} placeholder="1000.••••" />
              </Field>
            </div>
          )}

          {provider === 'zoho_desk' && !status.zohoDeskConfigured && (
            <div className="rounded-[10px] bg-orb-subtle px-3.5 py-3 orb-small text-orb-secondary">
              Zoho isn’t set up on this server yet. Ask your KGT administrator to configure the Zoho OAuth app first.
            </div>
          )}

          <div>
            <Button size="md" variant="primary" onClick={connect}
              disabled={!!busy || (provider === 'zoho_desk' && !status.zohoDeskConfigured)}
              className={(!!busy || (provider === 'zoho_desk' && !status.zohoDeskConfigured)) ? 'opacity-45' : ''}>
              {busy === 'connect' ? 'Verifying…' : `Connect ${PROVIDER_META[provider].label}`}
            </Button>
            <p className="mt-3 orb-small text-orb-secondary">
              We verify the credentials before saving, so “Connected” always means a working link. Everything secret is stored encrypted and never shown again.
            </p>
          </div>
        </>
      )}

      <Activity
        title="Recent ticket activity"
        logs={status.recentLogs || []}
        connected={connected}
        emptyConnected="No tickets pushed yet. Activity appears here as chats are escalated."
        emptyDisconnected="Connect a helpdesk to start creating tickets from escalations."
        onRefresh={() => refetch()}
        renderPrimary={(log) => (
          <>Ticket create{log.externalTicketId && <span className="text-orb-tertiary"> · #{log.externalTicketId}</span>}</>
        )}
      />

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
