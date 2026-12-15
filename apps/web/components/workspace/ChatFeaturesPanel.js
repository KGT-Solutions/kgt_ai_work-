import { useEffect, useState } from 'react';
import { Badge, Card, CardHeader, Skeleton } from '../ui';
import { useToast } from '../ui/toast';
import { IconLock } from '../ui/icons';

// The three plan-gated chat features, shown on the Guardrails page. Each row is
// the tenant's own on/off, but it is LIVE only when their subscription includes
// the feature. Entitlements are set by KGT (operator console) and are read-only
// here: a feature that isn't in the plan is shown locked, with its switch
// disabled, so a tenant can't turn on something they haven't bought.
//
// Reads/writes ws.getFeatures / ws.updateFeatures, which return the effective
// shape from services/featureAccess.js:
//   { imageUpload, voiceInput, speechToSpeech,
//     entitlements:{…}, preferences:{…} }
// where the top-level booleans are "live" (entitlement AND preference).

const FEATURES = [
  {
    key: 'imageUpload',
    pref: 'imagesEnabled',
    title: 'Photo upload',
    desc: 'Let visitors attach a photo in chat for the assistant to read.'
  },
  {
    key: 'voiceInput',
    pref: 'voiceInputEnabled',
    title: 'Voice input',
    desc: 'Let visitors speak instead of typing — their words are transcribed into the chat.'
  },
  {
    key: 'speechToSpeech',
    pref: 'speechToSpeechEnabled',
    title: 'Voice conversation',
    desc: 'Visitors speak and hear the assistant speak its answer back (speech-to-speech).'
  }
];

function ToggleSwitch({ checked, disabled, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={[
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
        checked ? 'bg-emerald-500' : 'bg-white/20',
        disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'
      ].join(' ')}
    >
      <span
        className={[
          'inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-5' : 'translate-x-1'
        ].join(' ')}
      />
    </button>
  );
}

// `features` / `onChange` are optional: pass them when the parent also needs the
// feature state (the Guardrails page locks its voice allowance on it); without
// them the panel loads and keeps its own copy.
export default function ChatFeaturesPanel({ ws, features, onChange }) {
  const toast = useToast();
  const [own, setOwn] = useState(null);
  const [busy, setBusy] = useState('');
  const controlled = features !== undefined;
  const f = controlled ? features : own;
  const setF = controlled ? onChange : setOwn;

  useEffect(() => {
    if (controlled) return undefined;
    let alive = true;
    ws.getFeatures().then((data) => { if (alive) setOwn(data); }).catch((e) => toast.error(e.message));
    return () => { alive = false; };
  }, [ws, controlled]);

  if (!f) return <Skeleton className="h-64" />;

  const toggle = async (feat) => {
    if (!f.entitlements[feat.key] || busy) return; // locked or a save in flight
    const next = !f.preferences[feat.key];
    setBusy(feat.key);
    try {
      const saved = await ws.updateFeatures({ [feat.pref]: next });
      setF(saved);
      toast.success(`${feat.title} turned ${saved.preferences[feat.key] ? 'on' : 'off'}.`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <Card>
      <CardHeader
        title="Chat features"
        description="Switch on the extras your plan includes. A feature that isn't in your subscription is shown locked — contact KGT to add it."
      />
      <div className="divide-y divide-white/[0.06]">
        {FEATURES.map((feat) => {
          const entitled = f.entitlements[feat.key];
          const on = f.preferences[feat.key];
          const live = f[feat.key];
          return (
            <div key={feat.key} className="flex items-start justify-between gap-4 p-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-fg">{feat.title}</span>
                  {!entitled && (
                    <Badge tone="neutral"><IconLock className="mr-1 inline h-3 w-3" />Not in your plan</Badge>
                  )}
                  {entitled && live && <Badge tone="success" dot>Live</Badge>}
                  {entitled && !live && <Badge tone="neutral">Off</Badge>}
                </div>
                <p className="mt-1 text-[13px] text-fg-3">{feat.desc}</p>
                {!entitled && (
                  <p className="mt-1 text-[13px] text-fg-3">Contact KGT to enable this on your subscription.</p>
                )}
              </div>
              <ToggleSwitch
                checked={!!(entitled && on)}
                disabled={!entitled || busy === feat.key}
                onChange={() => toggle(feat)}
                label={`${feat.title} ${entitled && on ? 'on' : 'off'}`}
              />
            </div>
          );
        })}
      </div>
    </Card>
  );
}
