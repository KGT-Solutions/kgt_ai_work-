import { useCallback, useEffect, useState } from 'react';
import { Button, Card, CardHeader, Checkbox, Field, Segmented, Spinner } from '../ui';
import { useToast } from '../ui/toast';
import { ConnectionSummary, CopyValue, FormError, Notice, SecretInput, StatusBadge, Steps, TextInput, useFormError } from './integrationKit';

// Email Connection, bring your own key: the company registers an OAuth app in
// ITS OWN Google Cloud project or Microsoft Entra directory, with the redirect
// URI shown here, and pastes its Client ID and secret. KGT keeps that client
// encrypted, sends the browser to the company's own consent screen, and the
// callback finishes the send-only link. KGT has no Google or Microsoft app.
// Custom SMTP (SmtpSettings, below on the page) still works; a connected
// account takes precedence.

const PROVIDERS = [
  { id: 'google', label: 'Google', mark: 'G', color: '#4285F4', note: 'Gmail / Google Workspace' },
  { id: 'microsoft', label: 'Microsoft', mark: 'M', color: '#0078D4', note: 'Outlook / Microsoft 365' }
];

// The per-email-type toggles, in display order.
const TOGGLES = [
  { key: 'leadAlerts', label: 'New lead alerts', desc: 'Email your team when a visitor leaves their email address.', bot: 'sales' },
  { key: 'attentionAlerts', label: 'Needs-attention alerts', desc: 'Email your team when the bot hands a visitor off to a person.' },
  { key: 'visitorConfirmation', label: 'Visitor confirmation', desc: 'Email the visitor a confirmation after they share their email.' }
];

// The callback's ?reason= word → plain words (the provider's own text is never passed back).
const CALLBACK_REASON = {
  expired: 'The connection took too long or was started again elsewhere. Click Continue again.',
  invalid_client: 'Google or Microsoft did not accept that Client ID and secret. Check both and try again.',
  redirect_mismatch: 'The redirect URI registered on your app does not match the one shown here. Copy it exactly and try again.',
  code_expired: 'The sign-in took too long. Please try again.',
  no_refresh_token: 'The provider did not give lasting access. Remove KGT Orb from your account\'s connected apps and try again.',
  access_denied: 'Access was not granted on the consent screen.',
  revoked: 'Access was revoked. Please connect again.'
};

export default function EmailConnections({ ws, bots = ['support', 'sales'] }) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState('google');
  const [form, setForm] = useState({ clientId: '', clientSecret: '', directoryId: '' });
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(null); // 'connect' | 'disconnect'
  const [note, setNote] = useState(null);
  const [savingToggle, setSavingToggle] = useState(null);
  const { error, fail, clear, bad } = useFormError();

  const load = useCallback(async () => {
    try {
      setStatus(await ws.getEmailConnection());
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [ws, toast]);

  useEffect(() => { load(); }, [load]);

  // The OAuth callback redirects back here with ?email=connected|error&reason=.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const result = params.get('email');
    if (!result) return;
    if (result === 'connected') toast.success('Email account connected. Your bot now sends through it.');
    else toast.error(CALLBACK_REASON[params.get('reason')] || 'Couldn’t connect that account. Please try again.');
    params.delete('email');
    params.delete('reason');
    const qs = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
  }, [toast]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const connect = async (e) => {
    e?.preventDefault();
    setBusy('connect');
    clear();
    try {
      const { authUrl } = await ws.connectEmail({
        provider, clientId: form.clientId.trim(), clientSecret: form.clientSecret.trim(),
        directoryId: provider === 'microsoft' ? form.directoryId.trim() : undefined
      });
      setForm({ clientId: '', clientSecret: '', directoryId: '' });
      if (authUrl) { window.location.href = authUrl; return; } // the company's own consent screen
      toast.error('Could not start the connection.');
    } catch (err) {
      fail(err);
    }
    setBusy(null);
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const r = await ws.disconnectEmail();
      setNote(r?.note || null);
      toast.success('Email account disconnected. Your SMTP server (or the platform default) is used.');
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (key, value) => {
    setSavingToggle(key);
    // Optimistic: reflect immediately, roll back on error.
    setStatus((s) => ({ ...s, toggles: { ...s.toggles, [key]: value } }));
    try {
      setStatus(await ws.saveEmailToggles({ [key]: value }));
    } catch (e) {
      toast.error(e.message);
      setStatus((s) => ({ ...s, toggles: { ...s.toggles, [key]: !value } }));
    } finally {
      setSavingToggle(null);
    }
  };

  if (loading || !status) {
    return <Card className="flex items-center gap-2 p-6 text-sm text-fg-3"><Spinner className="h-4 w-4" />Loading email connection…</Card>;
  }

  const connected = !!status.connected;
  const connectedProvider = connected ? PROVIDERS.find((p) => p.id === status.provider) : null;
  const meta = PROVIDERS.find((p) => p.id === provider);
  const showForm = !connected || formOpen;
  const ready = form.clientId.trim() && form.clientSecret.trim();

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Connect an email account"
          description="Send from your own Google or Microsoft mailbox with a send-only connection, using an app you register in your own account. Nothing can read your mail."
          action={<StatusBadge status={status} />} />
        <div className="space-y-5 p-5">
          {note && <Notice>{note}</Notice>}
          {!status.configured && (
            <Notice tone="warning">This server can't store keys right now, so an account can't be connected. You can still use custom SMTP below.</Notice>
          )}
          <ConnectionSummary status={status} account={connected ? `${connectedProvider?.label || status.provider} · ${status.email || 'connected'}` : null}>
            {status.directoryId && status.directoryId !== 'common' && <p>Directory: {status.directoryId}</p>}
          </ConnectionSummary>

          {connected && (
            <div className="flex flex-wrap gap-2">
              {!formOpen && <Button variant="secondary" onClick={() => { clear(); setProvider(status.provider || 'google'); setFormOpen(true); }}>Reconnect</Button>}
              <Button variant="danger" onClick={disconnect} loading={busy === 'disconnect'} disabled={!!busy}>Disconnect</Button>
            </div>
          )}

          {showForm && status.configured && (
            <form onSubmit={connect} className="space-y-4 rounded-xl border border-white/[0.07] bg-white/[0.015] p-4">
              <Segmented label="Email provider" value={provider} onChange={(v) => { setProvider(v); clear(); }}
                options={PROVIDERS.map((p) => ({ value: p.id, label: `${p.label} · ${p.note}` }))} />
              <Steps steps={status.providers?.[provider]?.steps} />
              <CopyValue label="Redirect URI (add this to your app exactly)" value={status.redirectUris?.[provider]} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={provider === 'microsoft' ? 'Application (client) ID' : 'Client ID'} htmlFor="em-cid">
                  <TextInput id="em-cid" value={form.clientId} onChange={set('clientId')}
                    placeholder={provider === 'microsoft' ? '00000000-0000-0000-0000-000000000000' : '….apps.googleusercontent.com'}
                    invalid={bad('clientId')} disabled={busy === 'connect'} />
                </Field>
                <Field label={provider === 'microsoft' ? 'Client secret Value' : 'Client secret'} htmlFor="em-secret">
                  <SecretInput id="em-secret" value={form.clientSecret} onChange={set('clientSecret')} placeholder="••••••••"
                    invalid={bad('clientSecret')} disabled={busy === 'connect'} />
                </Field>
              </div>
              {provider === 'microsoft' && (
                <Field label="Directory (tenant) ID" htmlFor="em-dir" hint="From the app's Overview page. Leave empty if the app accepts any Microsoft account.">
                  <TextInput id="em-dir" value={form.directoryId} onChange={set('directoryId')} placeholder="Optional"
                    invalid={bad('directoryId')} disabled={busy === 'connect'} />
                </Field>
              )}
              <FormError error={error} />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" loading={busy === 'connect'} disabled={!ready || !!busy}>
                  Continue to {meta.label} sign-in
                </Button>
                {connected && <Button variant="ghost" onClick={() => { setFormOpen(false); clear(); }}>Cancel</Button>}
                <span className="text-[12px] text-fg-3">Sign in with the mailbox that should send. Your client secret is stored encrypted and never shown again.</span>
              </div>
            </form>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Which emails to send"
          description="Turn individual email types on or off. Account-security emails (password resets, sign-in codes) are always sent and aren’t listed here." />
        <div className="divide-y divide-white/[0.06] p-5 pt-1">
          {TOGGLES.filter((t) => !t.bot || bots.includes(t.bot)).map((t) => (
            <div key={t.key} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium text-fg">{t.label}</p>
                <p className="text-[12.5px] leading-relaxed text-fg-3">{t.desc}</p>
              </div>
              <Checkbox checked={status.toggles?.[t.key] !== false} disabled={savingToggle === t.key}
                onChange={(e) => toggle(t.key, e.target.checked)}>
                <span className="text-[12.5px] text-fg-3">{status.toggles?.[t.key] !== false ? 'On' : 'Off'}</span>
              </Checkbox>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
