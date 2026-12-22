import { useEffect, useState } from 'react';
import { Toggle, Toast, IconClose, IconPlus } from '..';
import { useSession } from '../../shell/DashboardShell';

// "Emails Orb sends" — the three email types the bot sends, matching the
// dashboard Email-settings toggles (New lead alerts · Needs-attention alerts ·
// Visitor confirmation). Each row's on/off switch is wired to the real
// ws.getEmailConnection / saveEmailToggles (optimistic, rolls back on error).
// Account-security emails always send and aren't listed.

const EMAIL_TYPES = [
  { key: 'leadAlerts', title: 'New lead alerts', desc: 'Email your team when a visitor leaves their email address.' },
  { key: 'attentionAlerts', title: 'Needs-attention alerts', desc: 'Email your team when the bot hands a visitor off to a person.' },
  { key: 'visitorConfirmation', title: 'Visitor confirmation', desc: 'Email the visitor a confirmation after they share their email. It quotes only Orb’s answers from your knowledge, never what the visitor typed.' }
];

function TypeRow({ title, desc, on, busy, onToggle }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-4 lg:px-7">
      <div className="min-w-0">
        <p className="orb-body-strong text-orb-ink">{title}</p>
        <p className="mt-0.5 orb-small text-orb-secondary">{desc}</p>
      </div>
      <div className={busy ? 'opacity-50' : ''}>
        <Toggle checked={on} onChange={(v) => onToggle(v)} ariaLabel={title} />
      </div>
    </div>
  );
}

function AddressChip({ label, onRemove }) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-lg bg-orb-subtle px-2.5 orb-small-medium text-orb-ink">
      {label}
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="text-orb-tertiary transition-colors hover:text-orb-ink focus:outline-none"><IconClose size={11} /></button>
    </span>
  );
}

export default function EmailsCard({ recipients: initialRecipients = ['frontdesk@sanvifertility.in', 'nikita@sanvifertility.in'] }) {
  const { ws } = useSession();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState(null);
  const [toast, setToast] = useState(null);
  const [recipients, setRecipients] = useState(initialRecipients);

  useEffect(() => {
    let alive = true;
    ws.getEmailConnection()
      .then((s) => { if (alive) setStatus(s); })
      .catch((e) => { if (alive) setToast({ message: e.message || 'Could not load email settings.' }); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [ws]);

  // Optimistic: flip immediately, persist, roll back on error.
  const toggle = async (key, value) => {
    setSavingKey(key);
    setStatus((s) => ({ ...s, toggles: { ...s?.toggles, [key]: value } }));
    try {
      setStatus(await ws.saveEmailToggles({ [key]: value }));
    } catch (e) {
      setStatus((s) => ({ ...s, toggles: { ...s?.toggles, [key]: !value } }));
      setToast({ message: e.message || 'Could not update that email.' });
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="rounded-xl border border-orb-hairline bg-orb-white lg:rounded-2xl">
      <div className="border-b border-orb-hairline px-4 py-5 lg:px-7 lg:py-6">
        <p className="orb-card-title text-orb-ink">Emails Orb sends</p>
        <p className="mt-0.5 orb-small text-orb-secondary">Switch each one on or off. Account-security emails (password resets, sign-in codes) always send.</p>
      </div>

      {loading ? (
        <div className="p-4 lg:p-7"><div className="h-40 animate-pulse rounded-xl bg-orb-subtle" /></div>
      ) : (
        <div className="divide-y divide-orb-hairline">
          {EMAIL_TYPES.map((t) => (
            <TypeRow key={t.key} title={t.title} desc={t.desc}
              on={status?.toggles?.[t.key] !== false} busy={savingKey === t.key}
              onToggle={(v) => toggle(t.key, v)} />
          ))}
        </div>
      )}

      <div className="border-t border-orb-hairline px-4 py-4 lg:px-7">
        <p className="orb-small-medium text-orb-secondary">Team emails go to</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {recipients.map((a) => <AddressChip key={a} label={a} onRemove={() => setRecipients((xs) => xs.filter((x) => x !== a))} />)}
          <button type="button" className="inline-flex h-6 items-center gap-1 rounded-lg border border-dashed border-orb-stroke px-2.5 orb-small-medium text-orb-secondary transition-colors hover:border-orb-ink hover:text-orb-ink focus:outline-none">
            <IconPlus size={12} /> Add an address
          </button>
        </div>
      </div>

      <div className="border-t border-orb-hairline px-4 py-3.5 lg:px-7">
        <p className="orb-small text-orb-secondary">Emails sent by actions, like the price guide, use the same sender. Change them in Actions.</p>
      </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
