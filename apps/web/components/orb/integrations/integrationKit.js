import { useCallback, useEffect, useState } from 'react';
import { Pill, Button, Field, Input, Select, IconCheck, IconLink, cx } from '..';
import { BASE_URL } from '../../../lib/api';
import { timeAgo } from './util';

// Orb translation of the dashboard's workspace/integrationKit — the shared pieces
// for the bring-your-own-key (BYOK / Self-Client) integration panels. Same API
// contract: every status carries status / statusLabel / accountLabel /
// credentialHint / lastWorkedAt / lastError / needsReconnect; every failure is
// { error, code }. Error text is already written for the company (shown as-is);
// `code` only picks which field to highlight. Styled in the Orb design system
// (no red — "needs attention" and errors use the yellow / subtle tones).

// ── Status pill ──────────────────────────────────────────────────────────────
// Orb reserves colour for state: Vivid Blue = connected/live, Electric Yellow =
// needs attention, neutral = not connected.
const STATUS_TONE = { connected: 'blue', needs_attention: 'yellow', not_connected: 'neutral' };
export function StatusBadge({ status }) {
  const key = status?.status || (status?.connected ? 'connected' : 'not_connected');
  const label = status?.statusLabel || { connected: 'Connected', needs_attention: 'Needs attention', not_connected: 'Not connected' }[key];
  return <Pill tone={STATUS_TONE[key] || 'neutral'}>{label}</Pill>;
}

// ── Inline notice ────────────────────────────────────────────────────────────
// info = plain subtle box; warning/danger = subtle box with the yellow "needs
// you" marker (Orb never uses red).
export function Notice({ tone = 'info', children }) {
  return (
    <div role={tone === 'info' ? undefined : 'alert'} className="flex items-start gap-2 rounded-[10px] bg-orb-subtle px-3.5 py-3">
      {tone !== 'info' && <span className="mt-[5px] block size-2.5 shrink-0 rounded-full bg-orb-yellow" aria-hidden="true" />}
      <div className="orb-small text-orb-secondary">{children}</div>
    </div>
  );
}

// ── Connected summary ────────────────────────────────────────────────────────
export function ConnectionSummary({ status, account, children }) {
  if (!status) return null;
  const parts = [];
  const name = account || status.accountLabel;
  if (name) parts.push(name);
  if (status.credentialHint) parts.push(`•••• ${status.credentialHint}`);
  return (
    <div className="flex flex-col gap-3">
      {status.needsReconnect && (
        <Notice tone="warning">
          This was connected through KGT&apos;s old shared app, which no longer exists. Disconnect, then connect again with your own key.
        </Notice>
      )}
      {status.lastError?.message && (
        <Notice tone="warning">
          <span className="orb-small-medium text-orb-ink">Last attempt failed{status.lastError.at ? ` (${timeAgo(status.lastError.at)})` : ''}: </span>
          {status.lastError.message}
        </Notice>
      )}
      {status.connected && (
        <div className="orb-small text-orb-tertiary">
          {parts.length > 0 && <p className="orb-body-strong text-orb-ink">{parts.join(' · ')}</p>}
          <p>
            {status.lastWorkedAt ? `Last worked ${timeAgo(status.lastWorkedAt)}` : 'Not used yet'}
            {status.connectedAt ? ` · connected ${timeAgo(status.connectedAt)}` : ''}
            {status.connectedBy ? ` by ${status.connectedBy}` : ''}
          </p>
          {children}
        </div>
      )}
    </div>
  );
}

// ── Inputs ───────────────────────────────────────────────────────────────────
const invalidCls = (invalid) => (invalid ? 'border-orb-ink ring-1 ring-orb-ink' : '');

// A pasted secret: masked with a show/hide toggle, never autofilled or remembered.
export function SecretInput({ id, value, onChange, placeholder, invalid, disabled }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} autoCapitalize="off"
        value={value} onChange={onChange} placeholder={placeholder} disabled={disabled} className={cx('pr-14', invalidCls(invalid))} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide' : 'Show'}
        className="absolute inset-y-0 right-0 px-3 orb-small-medium text-orb-secondary hover:text-orb-ink">{show ? 'Hide' : 'Show'}</button>
    </div>
  );
}

export function TextInput({ id, value, onChange, placeholder, invalid, disabled }) {
  return (
    <Input id={id} autoComplete="off" spellCheck={false} autoCapitalize="off"
      value={value} onChange={onChange} placeholder={placeholder} disabled={disabled} className={invalidCls(invalid)} />
  );
}

// ── Numbered setup steps ─────────────────────────────────────────────────────
export function Steps({ steps, children }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 orb-small text-orb-secondary marker:text-orb-tertiary">
      {(steps || []).map((s, i) => <li key={i}>{s}</li>)}
      {children}
    </ol>
  );
}

// ── Copy-able read-only value (scope strings, webhook URLs) ───────────────────
function CopyButton({ value }) {
  const [done, setDone] = useState(false);
  const copy = () => {
    try { navigator.clipboard?.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* ignore */ }
  };
  return (
    <Button size="sm" variant="secondary" onClick={copy} className="shrink-0 gap-1.5">
      {done ? <><IconCheck size={13} /> Copied</> : 'Copy'}
    </Button>
  );
}

export function CopyValue({ label, value, hint, secret = false }) {
  const [revealed, setRevealed] = useState(!secret);
  if (!value) return null;
  return (
    <Field label={label} helper={hint}>
      <div className="flex items-center gap-2 rounded-lg border border-orb-stroke bg-orb-subtle py-1.5 pl-3 pr-1.5">
        <code className="min-w-0 flex-1 break-all orb-code text-orb-ink">{revealed ? value : '•'.repeat(Math.min(32, value.length))}</code>
        {secret && !revealed && (
          <button type="button" onClick={() => setRevealed(true)} className="shrink-0 px-2 orb-small-medium text-orb-secondary hover:text-orb-ink">Reveal</button>
        )}
        <CopyButton value={value} />
      </div>
    </Field>
  );
}

// webhookPath values are relative to the API's public address.
export const publicUrl = (path) => (path ? `${BASE_URL}${path}` : null);

// ── Region (Zoho data centre) select ─────────────────────────────────────────
export function RegionSelect({ value, onChange, options, regions, invalid, disabled }) {
  const list = options?.length ? options : (regions || []).map((r) => ({ value: r, label: `zoho.${r === 'com' ? 'com' : r}` }));
  return (
    <Select fullWidth value={value} onChange={onChange} options={list.map((o) => ({ value: o.value, label: o.label }))}
      className={cx(disabled && 'pointer-events-none opacity-60', invalid && 'ring-1 ring-orb-ink')} />
  );
}

export function regionConsoleUrl(status, region) {
  return status?.regionOptions?.find((o) => o.value === region)?.apiConsoleUrl || `https://api-console.zoho.${region === 'com' ? 'com' : region}`;
}

// ── Form-error helper (which field a code points at) ─────────────────────────
const FIELD_FOR_CODE = {
  invalid_region: ['region'], no_desk_org: ['region'],
  invalid_client: ['clientId', 'clientSecret', 'region'],
  rejected: ['token', 'apiKey', 'clientSecret'],
  code_expired: ['code'], no_refresh_token: ['code'], missing_scope: ['code', 'token'],
  not_found: ['freshdeskDomain', 'webAppUrl'], host_not_allowed: ['freshdeskDomain', 'webAppUrl'],
  choose_org: ['orgId'], org_not_found: ['orgId'],
  department_not_found: ['departmentId'], no_department: ['departmentId'],
  redirect_mismatch: ['clientId'],
  not_public: ['webAppUrl'], not_kgt_script: ['webAppUrl'], secret_mismatch: ['webAppUrl']
};
export function fieldsFor(err) {
  const code = err?.data?.code;
  const named = err?.data?.field;
  if (named) return [named];
  if (code === 'invalid_format' || code === 'missing') return [];
  return FIELD_FOR_CODE[code] || [];
}

export function useFormError() {
  const [error, setError] = useState(null);
  const fail = useCallback((e) => setError({ message: e?.message || 'Something went wrong. Please try again.', code: e?.data?.code || null, fields: fieldsFor(e) }), []);
  const clear = useCallback(() => setError(null), []);
  const bad = useCallback((field) => !!error?.fields?.includes(field), [error]);
  return { error, fail, clear, bad };
}

export function FormError({ error, children }) {
  if (!error) return null;
  return <Notice tone="danger">{error.message}{children}</Notice>;
}

// ── Activity list (GET /integrations/activity), newest first, cursor-paged ────
const RESULT_TONE = { success: 'blue', failed: 'yellow', pending: 'neutral', skipped: 'outline' };

export function ActivityList({ ws, integration, limit = 10, title = 'Activity', compact = false, refreshKey }) {
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async (next) => {
    if (next) setMore(true); else setLoading(true);
    try {
      const r = await ws.getIntegrationActivity({ integration: integration || undefined, limit, cursor: next || undefined });
      setItems((cur) => (next ? [...cur, ...(r.items || [])] : r.items || []));
      setCursor(r.nextCursor || null);
      setError(null);
    } catch (e) { setError(e.message); } finally { setLoading(false); setMore(false); }
  }, [ws, integration, limit]);

  useEffect(() => { load(null); }, [load, refreshKey]);

  return (
    <div>
      <div className="flex items-center justify-between">
        <h4 className="orb-body-strong text-orb-ink">{title}</h4>
        <button type="button" onClick={() => load(null)} className="orb-small-medium text-orb-tertiary transition-colors hover:text-orb-ink">Refresh</button>
      </div>
      <div className="mt-2">
        {loading ? (
          <div className="h-12 animate-pulse rounded-lg bg-orb-subtle" />
        ) : error ? (
          <p className="orb-small text-orb-secondary">{error}</p>
        ) : !items.length ? (
          <p className="orb-small text-orb-secondary">Nothing yet. Connections, changes and every send show up here.</p>
        ) : (
          <ul className="divide-y divide-orb-hairline">
            {items.map((it) => (
              <li key={it.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="flex min-w-0 items-start gap-2.5">
                  <Pill tone={RESULT_TONE[it.status] || 'neutral'} className="mt-0.5 capitalize">{it.status}</Pill>
                  <div className="min-w-0">
                    <p className="orb-small text-orb-ink">
                      {!integration && it.integrationLabel && <span className="orb-small-medium">{it.integrationLabel} · </span>}
                      {it.actionLabel}
                    </p>
                    {it.message && <p className="orb-small text-orb-secondary">{it.message}</p>}
                    {!compact && it.by && <p className="orb-small text-orb-tertiary">by {it.by}</p>}
                  </div>
                </div>
                <span className="shrink-0 orb-small text-orb-tertiary" title={new Date(it.at).toLocaleString()}>{timeAgo(it.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {cursor && !loading && (
        <Button size="sm" variant="secondary" onClick={() => load(cursor)} disabled={more} className="mt-2">{more ? 'Loading…' : 'Load more'}</Button>
      )}
    </div>
  );
}
