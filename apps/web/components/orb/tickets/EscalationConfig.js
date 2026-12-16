import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, Field, Input, Textarea, Checkbox, Toggle, Button, cx } from '..';
import { clientWorkspace } from '../../../lib/api';

// "Escalation & reply times" (Orb theme) — wired to the real workspace API via
// React Query: ws.getEscalation (load) + ws.saveEscalation (save). Same fields and
// behaviour as the dashboard EscalationSettings: trigger keywords, business hours,
// and the reply-ETA messaging shown when a chat is handed off to a person.
// Fully responsive (mobile: rows stack; inputs are 48px tall).
const DAYS = [
  ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'],
  ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']
];

// The UI edits one open range per day; the API accepts several, so we read the
// first range and write a single-range array (mirrors the dashboard component).
function hoursToRows(businessHours = {}) {
  const rows = {};
  for (const [key] of DAYS) {
    const r = Array.isArray(businessHours[key]) ? businessHours[key][0] : null;
    rows[key] = { open: r?.[0] || '09:00', close: r?.[1] || '17:00', enabled: !!r };
  }
  return rows;
}
function rowsToHours(rows) {
  const out = {};
  for (const [key] of DAYS) {
    const row = rows[key];
    if (row?.enabled) out[key] = [[row.open, row.close]];
  }
  return out;
}

export default function EscalationConfig() {
  const ws = useMemo(() => clientWorkspace(), []);
  const qc = useQueryClient();

  const { data: settings, isLoading, error } = useQuery({
    queryKey: ['orb-escalation'],
    queryFn: () => ws.getEscalation(),
    refetchOnWindowFocus: false // don't clobber in-progress edits
  });

  // Editable form state, hydrated from the query once it loads / after a save.
  const [keywords, setKeywords] = useState('');
  const [keywordsEnabled, setKeywordsEnabled] = useState(true);
  const [timezone, setTimezone] = useState('');
  const [rows, setRows] = useState(() => hoursToRows({}));
  const [eta, setEta] = useState('');
  const [offHours, setOffHours] = useState('');

  useEffect(() => {
    if (!settings) return;
    setKeywords((settings.triggerKeywords || []).join(', '));
    setKeywordsEnabled(settings.keywordsEnabled !== false);
    setTimezone(settings.businessTimezone || '');
    setRows(hoursToRows(settings.businessHours || {}));
    setEta(settings.replyEtaMinutes != null ? String(settings.replyEtaMinutes) : '');
    setOffHours(settings.offHoursEtaText || '');
  }, [settings]);

  const setRow = (key, patch) => setRows((r) => ({ ...r, [key]: { ...r[key], ...patch } }));
  const guessTz = () => { try { setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || ''); } catch { /* ignore */ } };

  const save = useMutation({
    mutationFn: () => ws.saveEscalation({
      triggerKeywords: keywords.split(/[,\n]/).map((k) => k.trim()).filter(Boolean),
      keywordsEnabled,
      businessTimezone: timezone.trim() || null,
      businessHours: rowsToHours(rows),
      replyEtaMinutes: eta === '' ? null : Number(eta),
      offHoursEtaText: offHours.trim() || null
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orb-escalation'] })
  });

  if (isLoading) {
    return <Card title="Escalation &amp; reply times"><p className="orb-small text-orb-secondary">Loading escalation settings…</p></Card>;
  }
  if (error) {
    return <Card title="Escalation &amp; reply times"><p className="orb-small text-orb-ink">{error.message || 'Could not load escalation settings.'}</p></Card>;
  }

  return (
    <Card title="Escalation &amp; reply times" subtitle="Decide what hands a chat off to a person, and what reply time visitors are told to expect.">
      <div className="flex flex-col gap-7">
        {/* Trigger keywords */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h4 className="orb-body-strong text-orb-ink">Trigger keywords</h4>
            <div className="flex items-center gap-2">
              <span className="orb-small text-orb-secondary">Enabled</span>
              <Toggle checked={keywordsEnabled} onChange={setKeywordsEnabled} ariaLabel="Enable trigger keywords" />
            </div>
          </div>
          <Field helper="Comma-separated. If a visitor's message contains one of these (as a whole word), the chat hands off to your team — on top of the built-in “talk to a human” detection.">
            <Textarea rows={2} value={keywords} onChange={(e) => setKeywords(e.target.value)} disabled={!keywordsEnabled} placeholder="refund, complaint, cancel my order, speak to manager" />
          </Field>
        </section>

        {/* Business hours */}
        <section className="flex flex-col gap-3 border-t border-orb-hairline pt-6">
          <h4 className="orb-body-strong text-orb-ink">Business hours</h4>
          <Field label="Timezone" helper='An IANA timezone, e.g. "Asia/Kolkata". Leave blank for UTC.'>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Asia/Kolkata" className="sm:max-w-xs" />
              <Button variant="secondary" size="md" onClick={guessTz} className="self-start">Use mine</Button>
            </div>
          </Field>
          <div className="flex flex-col gap-1.5">
            {DAYS.map(([key, label]) => {
              const row = rows[key];
              return (
                <div key={key} className="flex flex-wrap items-center gap-3 rounded-lg border border-orb-hairline px-3 py-2.5">
                  <div className="w-32">
                    <Checkbox checked={row.enabled} onChange={(e) => setRow(key, { enabled: e.target.checked })}>{label}</Checkbox>
                  </div>
                  <div className={cx('flex flex-1 items-center gap-2', !row.enabled && 'opacity-40')}>
                    <Input type="time" value={row.open} disabled={!row.enabled} onChange={(e) => setRow(key, { open: e.target.value })} className="w-32" />
                    <span className="orb-small text-orb-tertiary">to</span>
                    <Input type="time" value={row.close} disabled={!row.enabled} onChange={(e) => setRow(key, { close: e.target.value })} className="w-32" />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Reply ETA */}
        <section className="flex flex-col gap-4 border-t border-orb-hairline pt-6">
          <h4 className="orb-body-strong text-orb-ink">Reply ETA</h4>
          <Field label="During business hours, reply within (minutes)" helper="Shown to a visitor when they're handed off inside business hours. Leave blank for a generic “as soon as we can”.">
            <Input type="number" min="1" value={eta} onChange={(e) => setEta(e.target.value)} placeholder="30" className="sm:max-w-[12rem]" />
          </Field>
          <Field label="Outside business hours message" helper="Shown when a visitor is handed off outside business hours. Leave blank for a generic “we'll get back to you when we're back”.">
            <Textarea rows={2} value={offHours} onChange={(e) => setOffHours(e.target.value)} placeholder="We're closed right now — our team will reply the next working day." />
          </Field>
        </section>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-orb-hairline pt-5">
          {save.isError && <span className="orb-small text-orb-ink">{save.error?.message || 'Could not save.'}</span>}
          {save.isSuccess && !save.isPending && <span className="orb-small text-orb-secondary">Saved.</span>}
          <Button variant="primary" size="md" onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      </div>
    </Card>
  );
}
