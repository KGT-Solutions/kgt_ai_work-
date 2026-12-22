import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Input, Checkbox, Toast } from '..';
import { QK, useSheetsSync } from '../queries';
import { fmtWhen } from './util';

// Google Sheets sync — drawer panel (Orb translation of workspace/GoogleSheetsSync).
// Connect a Google account (tokens live encrypted on the server), pick a
// spreadsheet, and choose which events append a row. Append is fire-and-forget on
// the server — a broken sheet never affects a chat or lead capture. The callback
// returns ?sheets=connected to /integrations (handled by the directory).

const EVENT_LABELS = {
  'lead.created': 'New lead captured',
  'ticket.created': 'Ticket / escalation opened',
  'ticket.contact_added': 'Support visitor left their email',
  'chat.session.completed': 'Conversation completed'
};

export default function SheetsPanel({ ws }) {
  const qc = useQueryClient();
  const { data: status, isLoading } = useSheetsSync();
  const [connecting, setConnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sheetId, setSheetId] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [events, setEvents] = useState(['lead.created']);
  const [toast, setToast] = useState(null);

  // Seed the form from the saved config once it arrives.
  useEffect(() => {
    if (!status) return;
    setSheetId(status.spreadsheetId || '');
    setSheetName(status.spreadsheetName || '');
    setEvents(status.events?.length ? status.events : ['lead.created']);
  }, [status?.spreadsheetId, status?.spreadsheetName]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = async () => {
    setConnecting(true);
    try {
      const { authUrl } = await ws.connectSheets();
      if (authUrl) window.location.href = authUrl;
      else { setToast({ message: 'Could not start the connection.' }); setConnecting(false); }
    } catch (e) { setToast({ message: e.message }); setConnecting(false); }
  };

  const disconnect = async () => {
    setConnecting(true);
    try { await ws.disconnectSheets(); setToast({ message: 'Google Sheets disconnected.' }); qc.invalidateQueries({ queryKey: QK.sheets }); }
    catch (e) { setToast({ message: e.message }); } finally { setConnecting(false); }
  };

  const toggleEvent = (ev) => setEvents((cur) => (cur.includes(ev) ? cur.filter((e) => e !== ev) : [...cur, ev]));

  const save = async (patch) => {
    setSaving(true);
    try { await ws.saveSheetsSettings(patch); setToast({ message: 'Sheets sync settings saved.' }); qc.invalidateQueries({ queryKey: QK.sheets }); }
    catch (e) { setToast({ message: e.message }); } finally { setSaving(false); }
  };

  if (isLoading || !status) return <div className="h-40 animate-pulse rounded-xl bg-orb-subtle" />;

  const allEvents = status.availableEvents || Object.keys(EVENT_LABELS);

  return (
    <div className="flex flex-col gap-5">
      {!status.configured ? (
        <p className="orb-small text-orb-secondary">
          Google sign-in isn’t set up on this server yet. Your administrator can enable it to use Google Sheets sync.
        </p>
      ) : !status.connected ? (
        <div>
          <p className="mb-3 orb-small text-orb-secondary">Connect a Google account that can edit the spreadsheet you want rows added to.</p>
          <Button size="md" variant="primary" onClick={connect} disabled={connecting}>
            {connecting ? 'Redirecting…' : 'Connect Google account'}
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="orb-body-strong text-orb-ink">{status.email || 'Google account'}</p>
              <p className="orb-small text-orb-tertiary">Connected{status.connectedAt ? ` ${fmtWhen(status.connectedAt)}` : ''}{status.connectedBy ? ` by ${status.connectedBy}` : ''}.</p>
            </div>
            <Button size="md" variant="secondary" onClick={disconnect} disabled={connecting}>Disconnect</Button>
          </div>

          <Field label="Spreadsheet ID or link"
            helper="Paste the sheet’s URL or its ID (the long code in the URL). Make sure the connected account can edit it.">
            <Input value={sheetId} onChange={(e) => setSheetId(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" autoComplete="off" />
          </Field>
          <Field label="Tab name" helper="Which tab to append to. Leave blank for the first tab (Sheet1).">
            <Input value={sheetName} onChange={(e) => setSheetName(e.target.value)} placeholder="Sheet1" autoComplete="off" />
          </Field>

          <div>
            <p className="mb-2 orb-body-strong text-orb-ink">Append a row for these events</p>
            <div className="flex flex-col gap-2">
              {allEvents.map((ev) => (
                <Checkbox key={ev} checked={events.includes(ev)} onChange={() => toggleEvent(ev)}>
                  <span className="text-orb-ink">{EVENT_LABELS[ev] || ev} <span className="text-orb-tertiary">· {ev}</span></span>
                </Checkbox>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button size="md" variant="secondary" disabled={saving}
              onClick={() => save({ spreadsheetId: sheetId.trim(), spreadsheetName: sheetName.trim(), events })}>
              {saving ? 'Saving…' : 'Save settings'}
            </Button>
            <Checkbox checked={status.enabled}
              onChange={(e) => save({ spreadsheetId: sheetId.trim(), spreadsheetName: sheetName.trim(), events, enabled: e.target.checked })}>
              <span className="text-orb-ink">{status.enabled ? 'Syncing is on' : 'Syncing is off'}</span>
            </Checkbox>
            {status.lastStatus && (
              <span className="orb-small text-orb-tertiary">Last: {status.lastStatus}{status.lastSyncAt ? ` · ${fmtWhen(status.lastSyncAt)}` : ''}</span>
            )}
          </div>
        </>
      )}

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
