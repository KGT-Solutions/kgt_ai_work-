import { useEffect, useState } from 'react';
import { Card, Pill, Button, Field, Input, Checkbox, Toggle, Toast, IconLock, IconClose, cx } from '..';
import { useSession } from '../../shell/DashboardShell';

// Guardrails — Orb translation of the dashboard GuardrailsSettings + ChatFeaturesPanel.
// Plan-gated chat features (photo upload / voice input / voice conversation) via
// getFeatures/updateFeatures — each row is the tenant's own on/off but LIVE only
// when their subscription includes it (entitlement, read-only here). Then the one
// TenantGuardrails row (rate limit, spam auto-pause, country blocking, voice
// allowance) via getGuardrails/updateGuardrails.

const FEATURES = [
  { key: 'imageUpload', pref: 'imagesEnabled', title: 'Photo upload', desc: 'Let visitors attach a photo in chat for the assistant to read.' },
  { key: 'voiceInput', pref: 'voiceInputEnabled', title: 'Voice input', desc: 'Let visitors speak instead of typing — transcribed into the chat.' },
  { key: 'speechToSpeech', pref: 'speechToSpeechEnabled', title: 'Voice conversation', desc: 'Visitors speak and hear the assistant speak back (speech-to-speech).' }
];
const numOrNull = (s) => { const v = String(s).trim(); if (!v) return null; const n = Number(v); return Number.isFinite(n) ? n : NaN; };

export default function GuardrailsStudio() {
  const { ws } = useSession();
  const [g, setG] = useState(null);
  const [features, setFeatures] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyFeat, setBusyFeat] = useState('');
  const [country, setCountry] = useState('');
  const [toast, setToast] = useState(null);

  useEffect(() => {
    let alive = true;
    Promise.all([ws.getGuardrails(), ws.getFeatures()])
      .then(([guard, feats]) => { if (alive) { setG(guard); setFeatures(feats); } })
      .catch((e) => setToast({ message: e.message }));
    return () => { alive = false; };
  }, [ws]);

  if (!g || !features) return <div className="h-96 animate-pulse rounded-2xl bg-orb-subtle" />;

  const voiceEntitled = !!features.entitlements.speechToSpeech;
  const set = (patch) => setG((prev) => ({ ...prev, ...patch }));

  const toggleFeature = async (feat) => {
    if (!features.entitlements[feat.key] || busyFeat) return;
    const next = !features.preferences[feat.key];
    setBusyFeat(feat.key);
    try {
      const saved = await ws.updateFeatures({ [feat.pref]: next });
      setFeatures(saved);
      setToast({ message: `${feat.title} turned ${saved.preferences[feat.key] ? 'on' : 'off'}.` });
    } catch (e) { setToast({ message: e.message }); } finally { setBusyFeat(''); }
  };

  const addCountry = () => {
    const code = country.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) { setToast({ message: 'Enter a 2-letter country code, e.g. RU' }); return; }
    if (!g.blockedCountries.includes(code)) set({ blockedCountries: [...g.blockedCountries, code] });
    setCountry('');
  };
  const removeCountry = (c) => set({ blockedCountries: g.blockedCountries.filter((x) => x !== c) });

  const save = async () => {
    const maxMessages = numOrNull(g.maxMessages ?? '');
    const windowSeconds = numOrNull(g.windowSeconds ?? '');
    const voiceMonthlyMinutes = numOrNull(g.voiceMonthlyMinutes ?? '');
    if (Number.isNaN(maxMessages) || Number.isNaN(windowSeconds)) { setToast({ message: 'Rate limits must be whole numbers' }); return; }
    if (Number.isNaN(voiceMonthlyMinutes)) { setToast({ message: 'The voice limit must be a whole number of minutes' }); return; }
    setSaving(true);
    try {
      const saved = await ws.updateGuardrails({
        maxMessages, windowSeconds, limitMessage: g.limitMessage || null,
        spamCheckEnabled: !!g.spamCheckEnabled, blockedCountries: g.blockedCountries, voiceMonthlyMinutes
      });
      setG(saved);
      setToast({ message: 'Guardrails saved.' });
    } catch (e) { setToast({ message: e.message }); } finally { setSaving(false); }
  };

  return (
    <div className="flex flex-col gap-3 lg:gap-7">
      <Card title="Chat features" subtitle="Switch on the extras your plan includes. A feature that isn’t in your subscription is locked — contact KGT to add it.">
        <div className="divide-y divide-orb-hairline">
          {FEATURES.map((feat) => {
            const entitled = features.entitlements[feat.key];
            const on = features.preferences[feat.key];
            const live = features[feat.key];
            return (
              <div key={feat.key} className="flex items-start justify-between gap-4 py-4 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="orb-body-strong text-orb-ink">{feat.title}</span>
                    {!entitled && <Pill tone="neutral" className="gap-1"><IconLock size={11} />Not in your plan</Pill>}
                    {entitled && live && <Pill tone="blue">Live</Pill>}
                    {entitled && !live && <Pill tone="neutral">Off</Pill>}
                  </div>
                  <p className="mt-1 orb-small text-orb-secondary">{feat.desc}</p>
                  {!entitled && <p className="mt-1 orb-small text-orb-tertiary">Contact KGT to enable this on your subscription.</p>}
                </div>
                <div className={cx(!entitled || busyFeat === feat.key ? 'pointer-events-none opacity-40' : '')}>
                  <Toggle checked={!!(entitled && on)} onChange={() => toggleFeature(feat)} ariaLabel={feat.title} />
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Rate limit per visitor" subtitle="How many messages one visitor may send in a window, and the message shown when they hit it. Blank = platform default.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Messages"><Input type="number" min="1" max="1000" value={g.maxMessages ?? ''} onChange={(e) => set({ maxMessages: e.target.value })} placeholder="e.g. 20" /></Field>
          <Field label="Every (seconds)"><Input type="number" min="1" max="3600" value={g.windowSeconds ?? ''} onChange={(e) => set({ windowSeconds: e.target.value })} placeholder="e.g. 60" /></Field>
          <Field label="Limit-reached message" className="sm:col-span-2"><Input value={g.limitMessage ?? ''} maxLength={300} onChange={(e) => set({ limitMessage: e.target.value })} placeholder="You’re sending messages very quickly. Please wait a moment and try again." /></Field>
        </div>
      </Card>

      <Card title="Spam detection" subtitle="Auto-pause a conversation that looks like spam. You can resume it from Conversations.">
        <Checkbox checked={!!g.spamCheckEnabled} onChange={(e) => set({ spamCheckEnabled: e.target.checked })}>
          <span className="text-orb-ink">Auto-pause conversations detected as spam</span>
        </Checkbox>
      </Card>

      <Card title="Country blocking" subtitle="Countries whose visitors are blocked (by IP). A VPN can bypass this, so treat it as a deterrent.">
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <Input value={country} onChange={(e) => setCountry(e.target.value)} maxLength={2} placeholder="2-letter code, e.g. RU"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCountry(); } }} className="w-48" />
            <Button size="md" variant="secondary" onClick={addCountry}>Add</Button>
          </div>
          {g.blockedCountries.length === 0 ? <p className="orb-small text-orb-secondary">No countries blocked.</p> : (
            <div className="flex flex-wrap gap-2">
              {g.blockedCountries.map((c) => (
                <span key={c} className="inline-flex h-6 items-center gap-1.5 rounded-lg bg-orb-subtle px-2.5 orb-small-medium text-orb-ink">
                  {c}
                  <button type="button" onClick={() => removeCountry(c)} aria-label={`Remove ${c}`} className="text-orb-tertiary hover:text-orb-ink"><IconClose size={11} /></button>
                </span>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card title="Voice allowance" subtitle="Minutes of voice (speech-to-speech) per month. Blank = platform default, 0 = unlimited. Over the limit, voice visitors are asked to type.">
        <div className="flex flex-col gap-2">
          {!voiceEntitled && <Pill tone="neutral" className="gap-1"><IconLock size={11} />Voice conversation is not in your plan</Pill>}
          <Field label="Minutes per month" className="sm:max-w-xs">
            <Input type="number" min="0" value={g.voiceMonthlyMinutes ?? ''} onChange={(e) => set({ voiceMonthlyMinutes: e.target.value })} placeholder="Platform default" disabled={!voiceEntitled} />
          </Field>
        </div>
      </Card>

      <div className="flex justify-end">
        <Button size="md" variant="primary" onClick={save} disabled={saving} className={saving ? 'opacity-45' : ''}>{saving ? 'Saving…' : 'Save guardrails'}</Button>
      </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
