import { useEffect, useState } from 'react';
import { Pill, Button, Field, Input, Checkbox, Toast, cx } from '..';
import { useSession } from '../../shell/DashboardShell';

// "Sender" — custom outbound SMTP for the tenant, matching the dashboard Email
// settings (SmtpSettings): a Gmail/Outlook preset picker that fills host+port,
// then host / port / username / password / from. The password is write-only —
// the API returns it masked, and saving/testing with the mask unchanged reuses
// the stored one. Wired to ws.getSmtpConfig / saveSmtpConfig / testSmtpConfig.

const MASK = '********';
const EMPTY = { provider: '', smtpHost: '', smtpPort: 587, smtpUser: '', smtpPass: '', smtpFrom: '', isEnabled: true };
const PROVIDERS = {
  gmail: { label: 'Gmail', mark: 'G', color: '#EA4335', host: 'smtp.gmail.com', port: 587 },
  outlook: { label: 'Outlook', mark: 'O', color: '#0078D4', host: 'smtp.office365.com', port: 587 }
};

export default function SenderCard() {
  const { ws } = useSession();
  const [form, setForm] = useState(EMPTY);
  const [hasPassword, setHasPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [toast, setToast] = useState(null);

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const chooseProvider = (id) => setForm((f) => ({ ...f, provider: id, smtpHost: PROVIDERS[id].host, smtpPort: PROVIDERS[id].port }));

  useEffect(() => {
    let alive = true;
    ws.getSmtpConfig()
      .then((cfg) => {
        if (!alive) return;
        setHasPassword(!!cfg.hasPassword);
        setForm({
          provider: cfg.provider || '', smtpHost: cfg.smtpHost || '', smtpPort: cfg.smtpPort ?? 587, smtpUser: cfg.smtpUser || '',
          smtpPass: cfg.smtpPass || '', smtpFrom: cfg.smtpFrom || '', isEnabled: cfg.configured ? !!cfg.isEnabled : true
        });
      })
      .catch((e) => setToast({ message: e.message || 'Could not load email settings.' }))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [ws]);

  const payload = () => ({
    provider: form.provider || '', smtpHost: form.smtpHost.trim(), smtpPort: Number(form.smtpPort),
    smtpUser: form.smtpUser.trim(), smtpPass: form.smtpPass, smtpFrom: form.smtpFrom.trim(), isEnabled: form.isEnabled
  });
  const incomplete = !form.smtpHost.trim() || !form.smtpUser.trim() || !form.smtpFrom.trim() || !form.smtpPort || !(form.smtpPass || hasPassword);

  const test = async () => {
    setTesting(true);
    try {
      const r = await ws.testSmtpConfig(payload());
      if (r.ok) setToast({ message: 'Connection succeeded — these credentials work.' });
      else setToast({ message: `Connection failed${r.error ? `: ${r.error}` : ''}.${r.hint ? ` ${r.hint}` : ''}` });
    } catch (e) { setToast({ message: e.message || 'Could not test the connection.' }); } finally { setTesting(false); }
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cfg = await ws.saveSmtpConfig(payload());
      setHasPassword(!!cfg.hasPassword);
      setForm((f) => ({ ...f, smtpPass: cfg.smtpPass || '' })); // now masked
      setShowPass(false);
      setToast({ message: 'Email settings saved.' });
    } catch (e2) { setToast({ message: e2.message || 'Could not save email settings.' }); } finally { setSaving(false); }
  };

  const providerName = PROVIDERS[form.provider]?.label;
  const passHelp = hasPassword ? 'A password is saved. Leave this unchanged to keep it, or type a new one to replace it.'
    : form.provider === 'gmail' ? 'Gmail needs a 16-character App Password (2-Step Verification on).'
      : form.provider === 'outlook' ? 'Microsoft 365 needs SMTP AUTH enabled (and an app password if MFA is on).'
        : 'Use an app password if your mailbox has two-step sign-in.';

  return (
    <div className="flex h-full flex-col rounded-xl border border-orb-hairline bg-orb-white lg:rounded-2xl">
      <div className="flex items-start justify-between gap-3 border-b border-orb-hairline px-4 py-5 lg:px-7 lg:py-6">
        <div>
          <p className="orb-card-title text-orb-ink">Sender</p>
          <p className="mt-0.5 orb-small text-orb-secondary">Send from your own mailbox instead of the platform default.</p>
        </div>
        {!loading && <Pill tone={form.isEnabled && hasPassword ? 'tint' : 'neutral'}>{form.isEnabled && hasPassword ? 'Your mailbox' : 'Platform default'}</Pill>}
      </div>

      {loading ? (
        <div className="p-4 lg:p-7"><div className="h-64 animate-pulse rounded-xl bg-orb-subtle" /></div>
      ) : (
        <form onSubmit={save} className="flex flex-1 flex-col gap-5 px-4 py-5 lg:px-7 lg:py-6">
          <Checkbox checked={form.isEnabled} onChange={(e) => setForm((f) => ({ ...f, isEnabled: e.target.checked }))}>
            <span className="orb-body-strong text-orb-ink">Use my own email account</span>
          </Checkbox>

          <fieldset disabled={!form.isEnabled} className={cx('flex flex-col gap-5', !form.isEnabled && 'opacity-50')}>
            {/* Provider preset picker — fills host + port */}
            <div>
              <p className="orb-small-medium text-orb-secondary">Choose your email provider</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {Object.entries(PROVIDERS).map(([id, p]) => (
                  <button key={id} type="button" onClick={() => chooseProvider(id)} aria-pressed={form.provider === id}
                    className={cx('flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors',
                      form.provider === id ? 'border-orb-ink bg-orb-subtle' : 'border-orb-stroke hover:border-orb-ink')}>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg orb-small-strong text-orb-white" style={{ backgroundColor: p.color }}>{p.mark}</span>
                    <span className="min-w-0">
                      <span className="block orb-body-strong text-orb-ink">{p.label}</span>
                      <span className="block truncate orb-small text-orb-tertiary">{p.host}</span>
                    </span>
                  </button>
                ))}
              </div>
              {providerName && <p className="mt-2 orb-small text-orb-tertiary">{providerName} selected — host and port filled in.</p>}
            </div>

            <div className="flex gap-3">
              <Field label="Mail server (SMTP)" className="flex-1"><Input value={form.smtpHost} onChange={set('smtpHost')} placeholder="smtp.yourdomain.com" autoComplete="off" /></Field>
              <Field label="Port" className="w-24"><Input type="number" min={1} max={65535} value={form.smtpPort} onChange={set('smtpPort')} /></Field>
            </div>
            <Field label="Username" helper="Usually the full email address."><Input value={form.smtpUser} onChange={set('smtpUser')} placeholder="alerts@yourdomain.com" autoComplete="off" /></Field>
            <Field label="Password" helper={passHelp}>
              <div className="relative">
                <Input type={showPass ? 'text' : 'password'} value={form.smtpPass} onChange={set('smtpPass')}
                  placeholder={hasPassword ? MASK : 'Enter password'} autoComplete="new-password" className="pr-16" />
                <button type="button" onClick={() => setShowPass((s) => !s)} aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 px-3 orb-small-medium text-orb-secondary hover:text-orb-ink">{showPass ? 'Hide' : 'Show'}</button>
              </div>
            </Field>
            <Field label="From address" helper={'The sender recipients see, e.g. "Acme Support <support@acme.com>". Must be an address this mailbox can send as.'}>
              <Input value={form.smtpFrom} onChange={set('smtpFrom')} placeholder="support@yourdomain.com" autoComplete="off" />
            </Field>
          </fieldset>

          <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-orb-hairline pt-4">
            <Button type="submit" size="md" variant="primary" disabled={saving || (form.isEnabled && incomplete)} className={saving || (form.isEnabled && incomplete) ? 'opacity-45' : ''}>
              {saving ? 'Saving…' : 'Save configuration'}
            </Button>
            <Button type="button" size="md" onClick={test} disabled={!form.isEnabled || testing || incomplete} className={!form.isEnabled || testing || incomplete ? 'opacity-45' : ''}>
              {testing ? 'Testing…' : 'Test connection'}
            </Button>
            <span className="orb-small text-orb-tertiary">Your password is encrypted before it’s stored and never shown again.</span>
          </div>
        </form>
      )}

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
