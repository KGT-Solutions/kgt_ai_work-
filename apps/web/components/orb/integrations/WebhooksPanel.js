import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Pill, Button, Field, Input, Checkbox, CodeBlock, Toast, cx } from '..';
import { QK, useWebhooks } from '../queries';
import { fmtWhen } from './util';

// Outbound webhooks — drawer panel (Orb translation of workspace/WebhooksPanel).
// Register HTTPS endpoints and subscribe each to events; KGT POSTs a signed JSON
// envelope (X-KGT-Signature) when they fire. The signing secret is shown ONCE on
// create/rotate and never again — the server only stores it encrypted. Status is
// the shared QK.webhooks query.

const EVENT_LABELS = {
  'lead.created': 'New lead captured',
  'ticket.created': 'Ticket / escalation opened',
  'ticket.contact_added': 'Support visitor left their email',
  'chat.session.completed': 'Conversation completed'
};
const STATUS_TONE = { success: 'tint', failed: 'yellow' };

export default function WebhooksPanel({ ws }) {
  const qc = useQueryClient();
  const { data, isLoading } = useWebhooks();
  const [creating, setCreating] = useState(false);
  const [url, setUrl] = useState('');
  const [desc, setDesc] = useState('');
  const [events, setEvents] = useState(['lead.created']);
  const [newSecret, setNewSecret] = useState(null); // { id, secret } shown once
  const [busyId, setBusyId] = useState(null);
  const [openLog, setOpenLog] = useState(null); // { webhookId, deliveries }
  const [toast, setToast] = useState(null);

  const refresh = () => qc.invalidateQueries({ queryKey: QK.webhooks });
  const allEvents = data?.events || Object.keys(EVENT_LABELS);
  const atMax = data && data.webhooks.length >= (data.max || 20);
  const toggleEvent = (ev) => setEvents((cur) => (cur.includes(ev) ? cur.filter((e) => e !== ev) : [...cur, ev]));

  const create = async () => {
    if (!url.trim()) { setToast({ message: 'Enter the URL to send events to.' }); return; }
    if (!events.length) { setToast({ message: 'Choose at least one event.' }); return; }
    setCreating(true);
    try {
      const created = await ws.createWebhook({ url: url.trim(), events, description: desc.trim() });
      setNewSecret({ id: created.id, secret: created.secret });
      setUrl(''); setDesc(''); setEvents(['lead.created']);
      setToast({ message: 'Webhook created. Copy its signing secret now — it won’t be shown again.' });
      refresh();
    } catch (e) { setToast({ message: e.message }); } finally { setCreating(false); }
  };

  const toggleEnabled = async (hook, enabled) => {
    setBusyId(hook.id);
    try { await ws.updateWebhook(hook.id, { enabled }); refresh(); }
    catch (e) { setToast({ message: e.message }); } finally { setBusyId(null); }
  };

  const test = async (hook) => {
    setBusyId(hook.id);
    try {
      const res = await ws.testWebhook(hook.id);
      if (res.ok) setToast({ message: `Test delivered (HTTP ${res.statusCode}).` });
      else setToast({ message: `Test failed${res.statusCode ? ` (HTTP ${res.statusCode})` : ''}: ${res.error || 'no response'}` });
      refresh();
    } catch (e) { setToast({ message: e.message }); } finally { setBusyId(null); }
  };

  const rotate = async (hook) => {
    setBusyId(hook.id);
    try {
      const res = await ws.rotateWebhookSecret(hook.id);
      setNewSecret({ id: hook.id, secret: res.secret });
      setToast({ message: 'New signing secret generated. Copy it now — it won’t be shown again.' });
    } catch (e) { setToast({ message: e.message }); } finally { setBusyId(null); }
  };

  const remove = async (hook) => {
    setBusyId(hook.id);
    try { await ws.deleteWebhook(hook.id); if (openLog?.webhookId === hook.id) setOpenLog(null); refresh(); }
    catch (e) { setToast({ message: e.message }); } finally { setBusyId(null); }
  };

  const showLog = async (hook) => {
    if (openLog?.webhookId === hook.id) { setOpenLog(null); return; }
    try {
      const { deliveries } = await ws.listWebhookDeliveries(hook.id);
      setOpenLog({ webhookId: hook.id, deliveries: deliveries || [] });
    } catch (e) { setToast({ message: e.message }); }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Add endpoint */}
      <div className="flex flex-col gap-4">
        <Field label="Endpoint URL" helper="We POST to this HTTPS URL. It must be publicly reachable.">
          <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/hooks/kgt" disabled={creating || atMax} />
        </Field>
        <Field label="Description" helper="Optional — a note to help you recognise this endpoint.">
          <Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Zapier catch hook" disabled={creating || atMax} />
        </Field>
        <div>
          <p className="mb-2 orb-body-strong text-orb-ink">Send these events</p>
          <div className="flex flex-col gap-2">
            {allEvents.map((ev) => (
              <Checkbox key={ev} checked={events.includes(ev)} onChange={() => toggleEvent(ev)}>
                <span className="text-orb-ink">{EVENT_LABELS[ev] || ev} <span className="text-orb-tertiary">· {ev}</span></span>
              </Checkbox>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button size="md" variant="primary" disabled={atMax || creating} className={atMax || creating ? 'opacity-45' : ''} onClick={create}>
            {creating ? 'Adding…' : 'Add webhook'}
          </Button>
          {atMax && <span className="orb-small text-orb-tertiary">You’ve reached the maximum of {data.max} webhooks.</span>}
        </div>

        {newSecret && (
          <div className="rounded-xl border border-orb-hairline bg-orb-subtle p-4">
            <p className="orb-body-strong text-orb-ink">Signing secret — copy it now</p>
            <p className="mt-0.5 orb-small text-orb-secondary">Stored encrypted; it will never be shown again. Use it to verify the X-KGT-Signature header.</p>
            <div className="mt-2"><CodeBlock code={newSecret.secret} /></div>
            <div className="mt-2"><Button size="sm" variant="secondary" onClick={() => setNewSecret(null)}>Dismiss</Button></div>
          </div>
        )}
      </div>

      {/* Existing endpoints */}
      <div className="border-t border-orb-hairline pt-5">
        <h4 className="orb-body-strong text-orb-ink">Your webhooks</h4>
        <p className="mt-0.5 orb-small text-orb-secondary">Enable or pause, send a test delivery, rotate the secret, or review recent deliveries.</p>
        <div className="mt-3">
          {isLoading ? (
            <div className="h-16 animate-pulse rounded-xl bg-orb-subtle" />
          ) : !data?.webhooks.length ? (
            <div className="rounded-xl border border-dashed border-orb-stroke px-4 py-8 text-center">
              <p className="orb-body-strong text-orb-ink">No webhooks yet</p>
              <p className="mt-1 orb-small text-orb-secondary">Add one above to start receiving events.</p>
            </div>
          ) : (
            <ul className="divide-y divide-orb-hairline overflow-hidden rounded-xl border border-orb-hairline">
              {data.webhooks.map((hook) => (
                <li key={hook.id} className="p-4">
                  <div className="flex flex-col gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill tone={hook.enabled ? 'tint' : 'neutral'}>{hook.enabled ? 'Active' : 'Paused'}</Pill>
                        {hook.lastStatus && <Pill tone={STATUS_TONE[hook.lastStatus] || 'neutral'}>last: {hook.lastStatus}</Pill>}
                        {hook.failureCount > 0 && <Pill tone="yellow">{hook.failureCount} recent failure{hook.failureCount === 1 ? '' : 's'}</Pill>}
                      </div>
                      <p className="mt-1 truncate orb-body-strong text-orb-ink" title={hook.url}>{hook.url}</p>
                      {hook.description && <p className="orb-small text-orb-tertiary">{hook.description}</p>}
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {(hook.events || []).map((ev) => <Pill key={ev} tone="outline">{EVENT_LABELS[ev] || ev}</Pill>)}
                      </div>
                      {hook.lastDeliveryAt && <p className="mt-1 orb-small text-orb-tertiary">Last delivery: {fmtWhen(hook.lastDeliveryAt)}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Checkbox checked={hook.enabled} onChange={(e) => toggleEnabled(hook, e.target.checked)}>
                        <span className="text-orb-tertiary">Enabled</span>
                      </Checkbox>
                      <Button size="sm" variant="secondary" disabled={busyId === hook.id} onClick={() => test(hook)}>Test</Button>
                      <Button size="sm" variant="secondary" disabled={busyId === hook.id} onClick={() => rotate(hook)}>Rotate secret</Button>
                      <Button size="sm" variant="secondary" disabled={busyId === hook.id} onClick={() => showLog(hook)}>{openLog?.webhookId === hook.id ? 'Hide log' : 'Deliveries'}</Button>
                      <Button size="sm" variant="secondary" disabled={busyId === hook.id} onClick={() => remove(hook)}>Delete</Button>
                    </div>
                  </div>
                  {openLog?.webhookId === hook.id && (
                    <div className="mt-3 rounded-lg border border-orb-hairline bg-orb-subtle p-3">
                      {!openLog.deliveries.length ? (
                        <p className="orb-small text-orb-secondary">No deliveries recorded yet.</p>
                      ) : (
                        <ul className="max-h-60 space-y-1 overflow-auto">
                          {openLog.deliveries.map((d) => (
                            <li key={d.id} className="flex flex-wrap items-center gap-2 orb-small">
                              <Pill tone={STATUS_TONE[d.status] || 'neutral'}>{d.status}</Pill>
                              <span className="text-orb-ink">{d.event}</span>
                              <span className="text-orb-tertiary">{d.statusCode ? `HTTP ${d.statusCode}` : 'no response'}{d.attempts > 1 ? ` · ${d.attempts} attempts` : ''}</span>
                              <span className={cx('ml-auto text-orb-tertiary')}>{fmtWhen(d.createdAt)}</span>
                              {d.error && <span className="w-full truncate text-orb-secondary" title={d.error}>{d.error}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
