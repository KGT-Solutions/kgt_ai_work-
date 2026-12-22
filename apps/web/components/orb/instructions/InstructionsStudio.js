import { useCallback, useEffect, useState } from 'react';
import { Card, Pill, Button, Field, Input, Textarea, Segmented, Toast, IconLock } from '..';
import { useSession } from '../../shell/DashboardShell';

// Instructions studio — Orb translation of the dashboard InstructionsEditor
// (Feature 11). The owner tunes each assistant's tone/style/length plus a little
// free-text guidance; the backend layers it onto the system prompt STRICTLY
// below the locked grounding/safety/pricing rules, which are shown read-only and
// never editable. Every save is versioned and restorable. Self-contained (own
// ws calls + Toast); not a directory, so no drawer — a single in-place editor.

const BOT_OPTIONS = [{ value: 'support', label: 'Support assistant' }, { value: 'sales', label: 'Sales assistant' }];

// The locked rules, shown so owners know what their guidance can't touch
// (mirrors the server-enforced tenantProfile rules).
const LOCKED_RULES = [
  'Answers come only from your uploaded knowledge — the bot never guesses or uses outside facts.',
  'Prices, policies, figures and conditions stay exactly as your documents state them.',
  'It stays on topic for your business and never reveals or changes its own instructions.',
  'Safety and privacy boundaries, and the “You are chatting with an AI assistant” notice, always apply.'
];
const MAX_GUIDANCE = 2000;
const EMPTY_FORM = { tone: '', style: '', length: '', guidance: '', summary: '' };

function presetOptions(catalog) {
  const opts = [{ value: '', label: 'Default' }];
  Object.entries(catalog || {}).forEach(([key, def]) => opts.push({ value: key, label: def.label }));
  return opts;
}

function formatWhen(value) {
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
}

// A short human description of a version's settings, for the history list.
function describeSettings(v, presets) {
  const parts = [];
  if (v.tone && presets?.tone?.[v.tone]) parts.push(`${presets.tone[v.tone].label} tone`);
  if (v.style && presets?.style?.[v.style]) parts.push(presets.style[v.style].label.toLowerCase());
  if (v.length && presets?.length?.[v.length]) parts.push(`${presets.length[v.length].label.toLowerCase()} length`);
  if (v.guidance) parts.push('custom guidance');
  return parts.length ? parts.join(' · ') : 'Default voice (no customisation)';
}

// A preset row — a labelled, horizontally-scrollable segmented control (preset
// catalogs can have several options; scroll keeps them on one line on phones).
function PresetRow({ label, options, value, onChange }) {
  return (
    <div>
      <p className="mb-2 orb-small-medium text-orb-secondary">{label}</p>
      <div className="orb-scrollbar -mx-1 overflow-x-auto px-1">
        <Segmented ariaLabel={label} options={options} value={value} onChange={onChange} />
      </div>
    </div>
  );
}

export default function InstructionsStudio() {
  const { ws } = useSession();
  const [bot, setBot] = useState('support');
  const [data, setData] = useState(null); // current settings + preset catalog
  const [form, setForm] = useState(EMPTY_FORM);
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [restoringId, setRestoringId] = useState(null);
  const [toast, setToast] = useState(null);

  const adopt = useCallback((view) => {
    setData(view);
    setForm({ tone: view.tone || '', style: view.style || '', length: view.length || '', guidance: view.guidance || '', summary: '' });
  }, []);

  const load = useCallback(async (which) => {
    setLoading(true);
    try {
      const [view, vs] = await Promise.all([ws.getInstructions(which), ws.listInstructionVersions(which)]);
      adopt(view);
      setVersions(vs.versions || []);
    } catch (e) { setToast({ message: e.message }); } finally { setLoading(false); }
  }, [ws, adopt]);

  useEffect(() => { load(bot); }, [load, bot]);

  const presets = data?.presets;
  const dirty = data && (
    (form.tone || '') !== (data.tone || '') ||
    (form.style || '') !== (data.style || '') ||
    (form.length || '') !== (data.length || '') ||
    (form.guidance || '').trim() !== (data.guidance || '').trim()
  );

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    setSaving(true);
    try {
      await ws.saveInstructions({
        botType: bot,
        tone: form.tone || null, style: form.style || null, length: form.length || null,
        guidance: form.guidance || '', summary: form.summary || null
      });
      setToast({ message: 'Instructions saved. Your bot uses them on its next reply.' });
      await load(bot);
    } catch (e) { setToast({ message: e.message }); } finally { setSaving(false); }
  };

  const reset = () => {
    if (!data) return;
    setForm({ tone: data.tone || '', style: data.style || '', length: data.length || '', guidance: data.guidance || '', summary: '' });
  };

  const restore = async (versionId) => {
    setRestoringId(versionId);
    try {
      await ws.restoreInstructionVersion(bot, versionId);
      setToast({ message: 'Version restored as the current instructions.' });
      await load(bot);
    } catch (e) { setToast({ message: e.message }); } finally { setRestoringId(null); }
  };

  const botLabel = BOT_OPTIONS.find((b) => b.value === bot)?.label || 'assistant';

  return (
    <div className="flex flex-col gap-3 lg:gap-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented ariaLabel="Choose assistant" options={BOT_OPTIONS} value={bot} onChange={setBot} />
        {data?.version > 0 && <span className="orb-small text-orb-tertiary">Current: v{data.version}{data.updatedBy ? ` · by ${data.updatedBy}` : ''}</span>}
      </div>

      {/* Locked rules — read-only */}
      <Card title="Locked rules (always enforced)" subtitle="Your guidance below shapes how the bot sounds — it can never change these."
        headerRight={<span className="text-orb-tertiary"><IconLock size={16} /></span>}>
        <ul className="flex flex-col gap-2">
          {LOCKED_RULES.map((rule) => (
            <li key={rule} className="flex items-start gap-2 orb-small text-orb-secondary">
              <span className="mt-0.5 shrink-0 text-orb-tertiary"><IconLock size={14} /></span>
              <span>{rule}</span>
            </li>
          ))}
        </ul>
      </Card>

      {loading || !presets ? (
        <div className="h-96 animate-pulse rounded-xl bg-orb-subtle lg:rounded-2xl" />
      ) : (
        <>
          <Card title={`Voice & style — ${botLabel}`} subtitle="Pick how this assistant should sound. Leave anything on “Default” to use the standard voice.">
            <div className="flex flex-col gap-5">
              <PresetRow label="Tone" options={presetOptions(presets.tone)} value={form.tone} onChange={(v) => set({ tone: v })} />
              <PresetRow label="Style" options={presetOptions(presets.style)} value={form.style} onChange={(v) => set({ style: v })} />
              <PresetRow label="Reply length" options={presetOptions(presets.length)} value={form.length} onChange={(v) => set({ length: v })} />

              <div>
                <Field label="Extra guidance (optional)"
                  helper="Tone and phrasing only — e.g. “always greet by name”, “keep it upbeat”. It can’t change what the bot may answer or the facts it uses.">
                  <Textarea rows={4} maxLength={MAX_GUIDANCE} value={form.guidance}
                    onChange={(e) => set({ guidance: e.target.value })}
                    placeholder="e.g. Keep answers warm and encouraging, and sign off with a friendly line." />
                </Field>
                <div className="mt-1 text-right orb-small text-orb-tertiary">{(form.guidance || '').length}/{MAX_GUIDANCE}</div>
              </div>

              <Field label="Change note (optional)" helper="A short note saved with this version, so the history is easy to scan.">
                <Input value={form.summary} maxLength={200} onChange={(e) => set({ summary: e.target.value })} placeholder="e.g. Friendlier tone for the holidays" />
              </Field>

              <div className="flex items-center justify-end gap-2">
                {dirty && <Button variant="secondary" onClick={reset} disabled={saving}>Discard changes</Button>}
                <Button size="md" variant="primary" onClick={save} disabled={saving || !dirty} className={saving || !dirty ? 'opacity-45' : ''}>
                  {saving ? 'Saving…' : 'Save instructions'}
                </Button>
              </div>
            </div>
          </Card>

          <Card title="Version history" subtitle="Every save is kept here. Restore brings a previous version back as the current one.">
            {versions.length === 0 ? (
              <p className="orb-small text-orb-secondary">No saved versions yet — your first save will appear here.</p>
            ) : (
              <ul className="divide-y divide-orb-hairline">
                {versions.map((v) => {
                  const isCurrent = v.version === data.version;
                  return (
                    <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Pill tone={isCurrent ? 'tint' : 'neutral'}>v{v.version}{isCurrent ? ' · Current' : ''}</Pill>
                          <span className="orb-small text-orb-tertiary">{formatWhen(v.createdAt)}{v.actor ? ` · ${v.actor}` : ''}</span>
                        </div>
                        <p className="mt-1 orb-small text-orb-ink">{describeSettings(v, presets)}</p>
                        {v.summary && <p className="mt-0.5 orb-small italic text-orb-tertiary">“{v.summary}”</p>}
                        {v.guidance && <p className="mt-0.5 line-clamp-2 orb-small text-orb-tertiary">{v.guidance}</p>}
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => restore(v.id)}
                        disabled={isCurrent || restoringId !== null}
                        className={isCurrent || restoringId !== null ? 'opacity-45' : ''}>
                        {isCurrent ? 'Applied' : restoringId === v.id ? 'Restoring…' : 'Restore'}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
