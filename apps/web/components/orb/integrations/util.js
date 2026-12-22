import { Pill, Button, IconRefresh } from '..';

// Shared bits for the Integrations cards (Orb translation of the dashboard
// workspace/*Integration panels). Same data shapes, same ws.* calls — only the
// chrome is the Orb design system.

export function timeAgo(value) {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '';
  const s = Math.max(1, Math.round((Date.now() - then) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(value).toLocaleDateString();
}

export function fmtWhen(v) {
  if (!v) return null;
  try { return new Date(v).toLocaleString(); } catch { return String(v); }
}

// Orb DS never uses red: a failure is the yellow "needs you" tone, a success is
// the blue tint, everything in-between is a neutral/outline pill.
const LOG_TONE = { SUCCESS: 'tint', FAILED: 'yellow', RETRYING: 'outline', SKIPPED: 'outline', PENDING: 'neutral' };

// "Recent activity" footer shared by the CRM / HubSpot / Helpdesk cards. `logs`
// is the provider's recentLogs; `renderPrimary(log)` returns the main line.
export function Activity({ title, logs = [], connected, emptyConnected, emptyDisconnected, onRefresh, renderPrimary }) {
  return (
    <div className="mt-6 border-t border-orb-hairline pt-5">
      <div className="flex items-center justify-between">
        <h4 className="orb-body-strong text-orb-ink">{title}</h4>
        <Button size="sm" variant="secondary" onClick={onRefresh} className="gap-1.5">
          <IconRefresh size={13} /> Refresh
        </Button>
      </div>
      {logs.length ? (
        <ul className="mt-2 divide-y divide-orb-hairline">
          {logs.map((log) => (
            <li key={log.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <Pill tone={LOG_TONE[log.status] || 'neutral'}>{log.status}</Pill>
                <div className="min-w-0">
                  <p className="truncate orb-small text-orb-ink">{renderPrimary(log)}</p>
                  {log.status !== 'SUCCESS' && log.error?.message && (
                    <p className="truncate orb-small text-orb-secondary">{log.error.message}</p>
                  )}
                </div>
              </div>
              <span className="shrink-0 orb-small text-orb-tertiary">{timeAgo(log.createdAt)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 orb-small text-orb-secondary">{connected ? emptyConnected : emptyDisconnected}</p>
      )}
    </div>
  );
}
