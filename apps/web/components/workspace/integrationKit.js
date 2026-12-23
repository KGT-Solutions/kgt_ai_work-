import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, CardHeader, CopyButton, Field, Input, SecretField, Select, Spinner } from '../ui';
import { BASE_URL } from '../../lib/api';

// Shared pieces for the bring-your-own-key integration cards (Zoho CRM,
// HubSpot, Zoho Desk / Freshdesk, Google Sheets, Email). The API contract is
// docs/BYOK_INTEGRATIONS_UI_HANDOVER.md: every status carries status /
// statusLabel / accountLabel / credentialHint / lastWorkedAt / lastError /
// needsReconnect, and every failure is { error, code }. The `error` text is
// already written for the company, so it is shown as it is; `code` only picks
// which field to highlight.

export function timeAgo(value) {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '';
  const s = Math.max(1, Math.round((Date.now() - then) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const STATUS_TONE = { connected: 'success', needs_attention: 'warning', not_connected: 'neutral' };

export function StatusBadge({ status }) {
  const key = status?.status || (status?.connected ? 'connected' : 'not_connected');
  const label = status?.statusLabel || { connected: 'Connected', needs_attention: 'Needs attention', not_connected: 'Not connected' }[key];
  return <Badge tone={STATUS_TONE[key] || 'neutral'} dot>{label}</Badge>;
}

export function Notice({ tone = 'info', children }) {
  const cls = {
    info: 'border-brand-400/25 bg-brand-400/[0.06] text-brand-100',
    warning: 'border-amber-400/25 bg-amber-400/[0.07] text-amber-100',
    danger: 'border-rose-400/25 bg-rose-400/[0.07] text-rose-100'
  }[tone];
  return <div className={`rounded-xl border px-4 py-3 text-[13px] leading-relaxed ${cls}`} role={tone === 'info' ? undefined : 'alert'}>{children}</div>;
}

// What a connected (or failing) integration shows: account, key hint, when it
// last worked, the last error while it is failing, and the old-KGT-app notice.
export function ConnectionSummary({ status, account, children }) {
  if (!status) return null;
  const parts = [];
  const name = account || status.accountLabel;
  if (name) parts.push(name);
  if (status.credentialHint) parts.push(`•••• ${status.credentialHint}`);
  return (
    <div className="space-y-3">
      {status.needsReconnect && (
        <Notice tone="warning">
          This was connected through KGT's old shared app, which no longer exists. Disconnect, then connect again with your own key.
        </Notice>
      )}
      {status.lastError?.message && (
        <Notice tone="warning">
          <span className="font-medium">Last attempt failed{status.lastError.at ? ` (${timeAgo(status.lastError.at)})` : ''}: </span>
          {status.lastError.message}
        </Notice>
      )}
      {status.connected && (
        <div className="text-[12.5px] leading-relaxed text-fg-3">
          {parts.length > 0 && <p className="text-[13.5px] font-medium text-fg">{parts.join(' · ')}</p>}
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

// A pasted secret: masked, never autofilled, never remembered by the browser.
export function SecretInput({ id, value, onChange, placeholder, invalid, disabled }) {
  return (
    <Input id={id} type="password" autoComplete="new-password" spellCheck={false} autoCapitalize="off"
      value={value} onChange={onChange} placeholder={placeholder} invalid={invalid} disabled={disabled} />
  );
}

export function TextInput({ id, value, onChange, placeholder, invalid, disabled }) {
  return (
    <Input id={id} autoComplete="off" spellCheck={false} autoCapitalize="off"
      value={value} onChange={onChange} placeholder={placeholder} invalid={invalid} disabled={disabled} />
  );
}

export function Steps({ steps, children }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-[12.5px] leading-relaxed text-fg-2 marker:text-fg-3">
      {(steps || []).map((s, i) => <li key={i}>{s}</li>)}
      {children}
    </ol>
  );
}

// A read-only value the company pastes somewhere else (scopes, redirect URIs,
// webhook URLs). secret: masked until revealed (a webhook URL carries a token).
export function CopyValue({ label, value, hint, secret = false }) {
  if (!value) return null;
  if (secret) return <Field label={label} hint={hint}><SecretField value={value} label={label} /></Field>;
  return (
    <Field label={label} hint={hint}>
      <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-obsidian/60 py-1.5 pl-3 pr-1.5">
        <code className="min-w-0 flex-1 break-all text-[12px] text-brand-100">{value}</code>
        <CopyButton value={value} />
      </div>
    </Field>
  );
}

// webhookPath values are relative to the API's public address.
export const publicUrl = (path) => (path ? `${BASE_URL}${path}` : null);

export function RegionSelect({ id, value, onChange, options, regions, invalid, disabled }) {
  const list = options?.length ? options : (regions || []).map((r) => ({ value: r, label: `zoho.${r === 'com' ? 'com' : r}` }));
  return (
    <Select id={id} value={value} onChange={onChange} disabled={disabled}
      className={invalid ? 'border-rose-400/60' : ''}>
      {list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  );
}

export function regionConsoleUrl(status, region) {
  return status?.regionOptions?.find((o) => o.value === region)?.apiConsoleUrl || `https://api-console.zoho.${region === 'com' ? 'com' : region}`;
}

// Which form field an error `code` points at (handover section 8).
const FIELD_FOR_CODE = {
  invalid_region: ['region'],
  no_desk_org: ['region'],
  invalid_client: ['clientId', 'clientSecret', 'region'],
  rejected: ['token', 'apiKey', 'clientSecret'],
  code_expired: ['code'],
  no_refresh_token: ['code'],
  missing_scope: ['code', 'token'],
  not_found: ['freshdeskDomain', 'webAppUrl'],
  host_not_allowed: ['freshdeskDomain', 'webAppUrl'],
  choose_org: ['orgId'],
  org_not_found: ['orgId'],
  department_not_found: ['departmentId'],
  no_department: ['departmentId'],
  redirect_mismatch: ['clientId'],
  not_public: ['webAppUrl'],
  not_kgt_script: ['webAppUrl'],
  secret_mismatch: ['webAppUrl']
};

// The `field` the API names for invalid_format / missing wins; else the code's own list.
export function fieldsFor(err) {
  const code = err?.data?.code;
  const named = err?.data?.field;
  if (named) return [named];
  if (code === 'invalid_format' || code === 'missing') return [];
  return FIELD_FOR_CODE[code] || [];
}

// One connect attempt's error state for a form: { message, code, fields }.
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

// ── Activity list (GET /integrations/activity), newest first, cursor-paged.

const RESULT_TONE = { success: 'success', failed: 'danger', pending: 'neutral', skipped: 'neutral' };

export function ActivityList({ ws, integration, limit = 10, title = 'Activity', compact = false, filterable = false, refreshKey }) {
  const [items, setItems] = useState([]);
  const [labels, setLabels] = useState({});
  const [cursor, setCursor] = useState(null);
  const [filter, setFilter] = useState(integration || '');
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async (next) => {
    if (next) setMore(true); else setLoading(true);
    try {
      const r = await ws.getIntegrationActivity({ integration: filter || undefined, limit, cursor: next || undefined });
      setItems((cur) => (next ? [...cur, ...(r.items || [])] : r.items || []));
      setLabels(r.integrations || {});
      setCursor(r.nextCursor || null);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
      setMore(false);
    }
  }, [ws, filter, limit]);

  useEffect(() => { load(null); }, [load, refreshKey]);

  const body = loading ? (
    <p className="flex items-center gap-2 py-3 text-[13px] text-fg-3"><Spinner className="h-3.5 w-3.5" />Loading activity…</p>
  ) : error ? (
    <p className="py-3 text-[13px] text-rose-300">{error}</p>
  ) : !items.length ? (
    <p className="py-3 text-[13px] text-fg-3">Nothing yet. Connections, changes and every send show up here.</p>
  ) : (
    <ul className="divide-y divide-white/[0.06]">
      {items.map((it) => (
        <li key={it.id} className="flex items-start justify-between gap-3 py-2.5">
          <div className="flex min-w-0 items-start gap-2.5">
            <Badge tone={RESULT_TONE[it.status] || 'neutral'} className="mt-0.5 capitalize">{it.status}</Badge>
            <div className="min-w-0">
              <p className="text-[13px] text-fg-2">
                {!integration && <span className="font-medium text-fg">{it.integrationLabel} · </span>}
                {it.actionLabel}
              </p>
              {it.message && <p className={`text-[12px] leading-relaxed ${it.status === 'failed' ? 'text-rose-300/90' : 'text-fg-3'}`}>{it.message}</p>}
              {!compact && it.by && <p className="text-[11.5px] text-fg-3">by {it.by}</p>}
            </div>
          </div>
          <span className="shrink-0 text-[11.5px] text-fg-3" title={new Date(it.at).toLocaleString()}>{timeAgo(it.at)}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-[13px] font-semibold text-fg">{title}</h4>
        <div className="flex items-center gap-3">
          {filterable && (
            <Select aria-label="Filter by integration" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-8 w-44 text-[12.5px]">
              <option value="">All integrations</option>
              {Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}
          <button type="button" onClick={() => load(null)} className="text-[12px] font-medium text-fg-3 transition hover:text-fg">Refresh</button>
        </div>
      </div>
      <div className="mt-1">{body}</div>
      {cursor && !loading && (
        <Button size="sm" variant="ghost" onClick={() => load(cursor)} loading={more} className="mt-1">Load more</Button>
      )}
    </div>
  );
}

// The page-level activity card: every integration, with a filter.
export function IntegrationActivityCard({ ws, refreshKey }) {
  return (
    <Card>
      <CardHeader title="Integration activity"
        description="Who connected, changed or disconnected what, and every lead, contact, ticket or row sent. Keys are never shown here." />
      <div className="p-5 pt-3">
        <ActivityList ws={ws} limit={25} title="All activity" filterable refreshKey={refreshKey} />
      </div>
    </Card>
  );
}
