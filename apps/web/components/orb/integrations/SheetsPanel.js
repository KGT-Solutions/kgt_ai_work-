import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Checkbox, CodeBlock, Toast } from '..';
import { QK, useSheetsSync } from '../queries';
import { defaultEventFor, eventsFor } from '../../../lib/botPreferences';
import { ActivityList, ConnectionSummary, FormError, Notice, StatusBadge, Steps, TextInput, useFormError } from './integrationKit';

// Google Sheets — drawer panel, bring-your-own-key (Orb translation of the
// dashboard GoogleSheetsSync). KGT never signs in to Google: it generates a small
// Apps Script, the company deploys it as a web app inside ITS OWN sheet and pastes
// the web app address back. KGT verifies it's the KGT script, then appends a row
// per chosen event. The setup token lives in component state only. Wired to
// ws.getSheetsScript / connectSheets / saveSheetsSettings / testSheets /
// disconnectSheets; status is the shared QK.sheets.

const EVENT_LABELS = {
  'lead.created': 'New lead captured',
  'ticket.created': 'Ticket / escalation opened',
  'ticket.contact_added': 'Support visitor left their email',
  'chat.session.completed': 'Conversation completed'
};
const CODE_HELP = {
  not_public: 'In the deployment, "Who has access" must be Anyone.',
  not_found: 'Copy the Web app URL (it ends in /exec), not the editor URL.',
  not_kgt_script: 'Code.gs must contain only the KGT script — paste it again.'
};
const BOTS = ['support', 'sales'];

export default function SheetsPanel({ ws }) {
  const qc = useQueryClient();
  const { data: status, isLoading } = useSheetsSync();
  const [setup, setSetup] = useState(null); // { script, setupToken, expiresAt, steps }
  const [webAppUrl, setWebAppUrl] = useState('');
  const [tab, setTab] = useState('');
  const [events, setEvents] = useState(() => defaultEventFor(BOTS));
  const [busy, setBusy] = useState(null); // 'script' | 'connect' | 'disconnect' | 'save' | 'test'
  const [note, setNote] = useState(null);
  const [activityKey, setActivityKey] = useState(0);
  const [toast, setToast] = useState(null);
  const { error, fail, clear, bad } = useFormError();

  // Seed tab + events from the saved config.
  useEffect(() => {
    if (!status) return;
    setTab(status.tabName || status.defaultTab || '');
    setEvents(status.events?.length ? status.events : defaultEventFor(BOTS));
  }, [status?.tabName, status?.defaultTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const bumpActivity = () => setActivityKey((k) => k + 1);
  const apply = (s) => { qc.setQueryData(QK.sheets, s); setTab(s.tabName || s.defaultTab || ''); setEvents(s.events?.length ? s.events : defaultEventFor(BOTS)); };

  const generate = async () => {
    setBusy('script'); clear();
    try { setSetup(await ws.getSheetsScript()); setWebAppUrl(''); }
    catch (e) { setToast({ message: e.message }); } finally { setBusy(null); }
  };

  const connect = async (e) => {
    e?.preventDefault();
    setBusy('connect'); clear(); setNote(null);
    try {
      const s = await ws.connectSheets({ webAppUrl: webAppUrl.trim(), setupToken: setup?.setupToken, sheetName: tab.trim() || undefined });
      apply(s); setSetup(null); setWebAppUrl('');
      setToast({ message: `Google Sheets connected${s.spreadsheetName ? ` to ${s.spreadsheetName}` : ''}.` });
    } catch (err) { fail(err); } finally { setBusy(null); bumpActivity(); }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try { const s = await ws.disconnectSheets(); apply(s); setNote(s?.note || null); setToast({ message: 'Google Sheets disconnected.' }); }
    catch (e) { setToast({ message: e.message }); } finally { setBusy(null); bumpActivity(); }
  };

  const save = async (patch, message = 'Sheets settings saved.') => {
    setBusy('save');
    try { apply(await ws.saveSheetsSettings(patch)); setToast({ message }); }
    catch (e) { setToast({ message: e.message }); } finally { setBusy(null); bumpActivity(); }
  };

  const test = async () => {
    setBusy('test');
    try { const r = await ws.testSheets(); if (r?.status) apply(r.status); setToast({ message: 'Test row added to your sheet.' }); }
    catch (e) { setToast({ message: e.message }); } finally { setBusy(null); bumpActivity(); }
  };

  if (isLoading || !status) return <div className="h-40 animate-pulse rounded-xl bg-orb-subtle" />;

  const connected = !!status.connected;
  const allEvents = eventsFor(BOTS, status.availableEvents || Object.keys(EVENT_LABELS));
  const toggleEvent = (ev) => setEvents((cur) => (cur.includes(ev) ? cur.filter((x) => x !== ev) : [...cur, ev]));
  const restart = ['secret_mismatch', 'setup_expired'].includes(error?.code);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <p className="orb-small text-orb-secondary">A small script in your sheet receives the rows; KGT never signs in to your Google account.</p>
        <StatusBadge status={status} />
      </div>

      {note && <Notice>{note}</Notice>}
      <ConnectionSummary status={status} account={status.spreadsheetName || status.accountLabel} />

      {!connected && !setup && (
        <div>
          <p className="mb-3 orb-small text-orb-secondary">Step 1: get your workspace&apos;s script. You&apos;ll paste it into the sheet that should receive rows.</p>
          <Button size="md" variant="primary" onClick={generate} disabled={busy === 'script'}>{busy === 'script' ? 'Getting…' : 'Get the script'}</Button>
        </div>
      )}

      {!connected && setup && (
        <form onSubmit={connect} className="flex flex-col gap-4">
          <Steps steps={setup.steps} />
          <div>
            <p className="mb-1 orb-small-medium text-orb-secondary">Code.gs</p>
            <CodeBlock code={setup.script} />
          </div>
          <Field label="Web app URL" helper="From the deployment screen. It ends in /exec.">
            <TextInput value={webAppUrl} onChange={(e) => setWebAppUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/…/exec" invalid={bad('webAppUrl') || error?.code === 'invalid_format'} disabled={busy === 'connect'} />
          </Field>
          <Field label="Tab name" helper={`Rows go to this tab; it is created if missing. Default: ${status.defaultTab || 'KGT Orb'}.`}>
            <TextInput value={tab} onChange={(e) => setTab(e.target.value)} placeholder={status.defaultTab || 'KGT Orb'} disabled={busy === 'connect'} />
          </Field>
          <FormError error={error}>
            {CODE_HELP[error?.code] && <> {CODE_HELP[error.code]}</>}
            {restart && <> <button type="button" className="underline" onClick={generate}>Generate a new script</button>.</>}
          </FormError>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="md" variant="primary" disabled={!webAppUrl.trim() || !!busy} className={!webAppUrl.trim() || !!busy ? 'opacity-45' : ''}>
              {busy === 'connect' ? 'Connecting…' : 'Connect sheet'}
            </Button>
            <Button size="md" variant="secondary" onClick={() => { setSetup(null); clear(); }}>Cancel</Button>
            {setup.expiresAt && <span className="orb-small text-orb-tertiary">Works until {new Date(setup.expiresAt).toLocaleString()}.</span>}
          </div>
        </form>
      )}

      {connected && (
        <>
          <Field label="Tab name" helper="Which tab rows are added to.">
            <TextInput value={tab} onChange={(e) => setTab(e.target.value)} placeholder={status.defaultTab || 'KGT Orb'} disabled={busy === 'save'} />
          </Field>
          <div>
            <p className="mb-2 orb-body-strong text-orb-ink">Add a row for these events</p>
            <div className="flex flex-col gap-2">
              {allEvents.map((ev) => (
                <Checkbox key={ev} checked={events.includes(ev)} onChange={() => toggleEvent(ev)}>
                  <span className="text-orb-ink">{EVENT_LABELS[ev] || ev}</span>
                </Checkbox>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="md" variant="secondary" disabled={!!busy} onClick={() => save({ tabName: tab.trim(), events })}>{busy === 'save' ? 'Saving…' : 'Save settings'}</Button>
            <Checkbox checked={!!status.enabled} onChange={(e) => save({ enabled: e.target.checked }, e.target.checked ? 'Sheets sync is on.' : 'Sheets sync is paused.')}>
              <span className="text-orb-ink">{status.enabled ? 'Sending rows' : 'Paused'}</span>
            </Checkbox>
            <span className="flex-1" />
            <Button size="md" variant="secondary" disabled={!!busy} onClick={test}>{busy === 'test' ? 'Testing…' : 'Send test row'}</Button>
            <Button size="md" variant="secondary" disabled={!!busy} onClick={disconnect}>Disconnect</Button>
          </div>
        </>
      )}

      <div className="border-t border-orb-hairline pt-5">
        <ActivityList ws={ws} integration="google_sheets" limit={5} title="Recent Sheets activity" compact refreshKey={activityKey} />
      </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
