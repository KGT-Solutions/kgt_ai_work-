import { useCallback, useEffect, useState } from 'react';
import { Button, Card, CardHeader, Checkbox, CodeBlock, Field, Spinner } from '../ui';
import { useToast } from '../ui/toast';
import { defaultEventFor, eventsFor } from '../../lib/botPreferences';
import { ActivityList, ConnectionSummary, FormError, Notice, StatusBadge, Steps, TextInput, useFormError } from './integrationKit';

// Google Sheets sync, bring your own key: KGT never signs in to Google. KGT
// generates a small Apps Script; the company deploys it as a web app inside ITS
// OWN sheet and pastes the web app address back. KGT checks it is the KGT
// script with the matching secret, then appends a row for each chosen event.
// The setup token lives in this component's state only, never in storage.

const EVENT_LABELS = {
  'lead.created': 'New lead captured',
  'ticket.created': 'Ticket / escalation opened',
  'ticket.contact_added': 'Support visitor left their email',
  'chat.session.completed': 'Conversation completed'
};

// Extra help for the Sheets error codes (handover section 7).
const CODE_HELP = {
  not_public: 'In the deployment, "Who has access" must be Anyone.',
  not_found: 'Copy the Web app URL (it ends in /exec), not the editor URL.',
  not_kgt_script: 'Code.gs must contain only the KGT script — paste it again.'
};

export default function GoogleSheetsSync({ ws, bots = ['support', 'sales'], onChange }) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [setup, setSetup] = useState(null); // { script, setupToken, expiresAt, steps }
  const [webAppUrl, setWebAppUrl] = useState('');
  const [tab, setTab] = useState('');
  const [events, setEvents] = useState(() => defaultEventFor(bots));
  const [busy, setBusy] = useState(null); // 'script' | 'connect' | 'disconnect' | 'save' | 'test'
  const [note, setNote] = useState(null);
  const [activityKey, setActivityKey] = useState(0);
  const { error, fail, clear, bad } = useFormError();

  const apply = useCallback((s) => {
    setStatus(s);
    setTab(s.tabName || s.defaultTab || '');
    setEvents(s.events?.length ? s.events : defaultEventFor(bots));
  }, [bots]);

  const load = useCallback(async () => {
    try { apply(await ws.getSheetsSync()); } catch (e) { toast.error(e.message); } finally { setLoading(false); }
  }, [ws, toast, apply]);
  useEffect(() => { load(); }, [load]);

  // Local activity reloads after every attempt; the page hears only of successes.
  const changed = () => setActivityKey((k) => k + 1);

  const generate = async () => {
    setBusy('script');
    clear();
    try {
      setSetup(await ws.getSheetsScript());
      setWebAppUrl('');
    } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };

  const connect = async (e) => {
    e?.preventDefault();
    setBusy('connect');
    clear();
    setNote(null);
    try {
      const s = await ws.connectSheets({ webAppUrl: webAppUrl.trim(), setupToken: setup?.setupToken, sheetName: tab.trim() || undefined });
      apply(s);
      setSetup(null);
      setWebAppUrl('');
      toast.success(`Google Sheets connected${s.spreadsheetName ? ` to ${s.spreadsheetName}` : ''}.`);
      onChange?.();
    } catch (err) { fail(err); } finally { setBusy(null); changed(); }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const s = await ws.disconnectSheets();
      apply(s);
      setNote(s?.note || null);
      toast.success('Google Sheets disconnected.');
      onChange?.();
    } catch (e) { toast.error(e.message); } finally { setBusy(null); changed(); }
  };

  const save = async (patch, message = 'Sheets settings saved.') => {
    setBusy('save');
    try { apply(await ws.saveSheetsSettings(patch)); toast.success(message); onChange?.(); }
    catch (e) { toast.error(e.message); } finally { setBusy(null); changed(); }
  };

  const test = async () => {
    setBusy('test');
    try {
      const r = await ws.testSheets();
      if (r?.status) apply(r.status);
      toast.success('Test row added to your sheet.');
      onChange?.();
    } catch (e) { toast.error(e.message); } finally { setBusy(null); changed(); }
  };

  if (loading || !status) {
    return <Card className="flex items-center gap-2 p-6 text-sm text-fg-3"><Spinner className="h-4 w-4" />Loading Google Sheets…</Card>;
  }

  const connected = !!status.connected;
  const allEvents = eventsFor(bots, status.availableEvents || Object.keys(EVENT_LABELS));
  const toggleEvent = (ev) => setEvents((cur) => (cur.includes(ev) ? cur.filter((x) => x !== ev) : [...cur, ev]));
  const restart = ['secret_mismatch', 'setup_expired'].includes(error?.code);

  return (
    <Card>
      <CardHeader title="Google Sheets"
        description="Add a row to your own Google Sheet for each lead, ticket or finished conversation. A small script in your sheet receives the rows; KGT never signs in to your Google account."
        action={<StatusBadge status={status} />} />
      <div className="space-y-5 p-5">
        {note && <Notice>{note}</Notice>}
        <ConnectionSummary status={status} account={status.spreadsheetName || status.accountLabel} />

        {!connected && !setup && (
          <div>
            <p className="mb-3 text-[13px] leading-relaxed text-fg-3">
              Step 1: get your workspace's script. You'll paste it into the sheet that should receive rows.
            </p>
            <Button variant="primary" loading={busy === 'script'} onClick={generate}>Get the script</Button>
          </div>
        )}

        {!connected && setup && (
          <form onSubmit={connect} className="space-y-4">
            <Steps steps={setup.steps} />
            <CodeBlock code={setup.script} filename="Code.gs" />
            <Field label="Web app URL" htmlFor="sheets-url" hint="From the deployment screen. It ends in /exec.">
              <TextInput id="sheets-url" value={webAppUrl} onChange={(e) => setWebAppUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/…/exec" invalid={bad('webAppUrl') || error?.code === 'invalid_format'} disabled={busy === 'connect'} />
            </Field>
            <Field label="Tab name" htmlFor="sheets-tab-new" hint={`Rows go to this tab; it is created if missing. Default: ${status.defaultTab || 'KGT Orb'}.`}>
              <TextInput id="sheets-tab-new" value={tab} onChange={(e) => setTab(e.target.value)} placeholder={status.defaultTab || 'KGT Orb'} disabled={busy === 'connect'} />
            </Field>
            <FormError error={error}>
              {CODE_HELP[error?.code] && <> {CODE_HELP[error.code]}</>}
              {restart && <> <button type="button" className="font-medium underline" onClick={generate}>Generate a new script</button>.</>}
            </FormError>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="primary" loading={busy === 'connect'} disabled={!webAppUrl.trim() || !!busy}>Connect sheet</Button>
              <Button variant="ghost" onClick={() => { setSetup(null); clear(); }}>Cancel</Button>
              {setup.expiresAt && <span className="text-[12px] text-fg-3">This script works until {new Date(setup.expiresAt).toLocaleString()}.</span>}
            </div>
          </form>
        )}

        {connected && (
          <>
            <Field label="Tab name" htmlFor="sheets-tab" hint="Which tab rows are added to.">
              <TextInput id="sheets-tab" value={tab} onChange={(e) => setTab(e.target.value)} placeholder={status.defaultTab || 'KGT Orb'} disabled={busy === 'save'} />
            </Field>
            <div>
              <p className="mb-2 text-[13px] font-medium text-fg">Add a row for these events</p>
              <div className="flex flex-col gap-2">
                {allEvents.map((ev) => (
                  <Checkbox key={ev} checked={events.includes(ev)} onChange={() => toggleEvent(ev)} disabled={busy === 'save'}>
                    <span className="text-[13px] text-fg-2">{EVENT_LABELS[ev] || ev}</span>
                  </Checkbox>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" loading={busy === 'save'} disabled={!!busy} onClick={() => save({ tabName: tab.trim(), events })}>Save settings</Button>
              <Checkbox checked={!!status.enabled} disabled={!!busy}
                onChange={(e) => save({ enabled: e.target.checked }, e.target.checked ? 'Sheets sync is on.' : 'Sheets sync is paused.')}>
                <span className="text-[12.5px] text-fg-2">{status.enabled ? 'Sending rows' : 'Paused'}</span>
              </Checkbox>
              <span className="flex-1" />
              <Button variant="secondary" loading={busy === 'test'} disabled={!!busy} onClick={test}>Send test row</Button>
              <Button variant="danger" loading={busy === 'disconnect'} disabled={!!busy} onClick={disconnect}>Disconnect</Button>
            </div>
          </>
        )}

        <div className="border-t border-white/[0.06] pt-5">
          <ActivityList ws={ws} integration="google_sheets" limit={5} title="Recent Sheets activity" compact refreshKey={activityKey} />
        </div>
      </div>
    </Card>
  );
}
