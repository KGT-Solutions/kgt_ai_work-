import { useCallback, useEffect, useState } from 'react';
import { Card, Button, Toast } from '..';
import { useSession } from '../../shell/DashboardShell';

// Chat-log retention — Orb translation of the dashboard RetentionSettings.
// Conversations are kept for a FIXED window (managed by KGT, read-only); this
// states the policy and offers an on-demand purge of anything past the window.
// Deleting is irreversible, so the purge previews the count (dry-run) and
// confirms before the real delete. Wired to getRetention / purgeSessions.

export default function RetentionCard() {
  const { ws } = useSession();
  const [loading, setLoading] = useState(true);
  const [purging, setPurging] = useState(false);
  const [settings, setSettings] = useState(null);
  const [preview, setPreview] = useState(null); // { eligible, cutoff } from a dry-run
  const [toast, setToast] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setSettings(await ws.getRetention()); } catch (e) { setToast({ message: e.message }); } finally { setLoading(false); }
  }, [ws]);
  useEffect(() => { load(); }, [load]);

  const days = settings?.retentionDays ?? 30;

  const runPreview = async () => {
    setPurging(true);
    try { setPreview(await ws.purgeSessions({ dryRun: true })); } catch (e) { setToast({ message: e.message }); } finally { setPurging(false); }
  };
  const runPurge = async () => {
    if (!preview?.eligible) return;
    if (!window.confirm(`Permanently delete ${preview.eligible} conversation(s) older than the ${days}-day window? This cannot be undone.`)) return;
    setPurging(true);
    try {
      const res = await ws.purgeSessions({ dryRun: false });
      setToast({ message: `Purged ${res.deleted} conversation(s).` });
      setPreview(null);
      await load();
    } catch (e) { setToast({ message: e.message }); } finally { setPurging(false); }
  };

  if (loading) return <Card title="Chat-log retention"><div className="h-24 animate-pulse rounded-xl bg-orb-subtle" /></Card>;

  return (
    <Card title="Chat-log retention" subtitle="How long conversations are kept on the KGT server before they’re automatically removed.">
      <div className="flex flex-col gap-5">
        <div className="rounded-xl border border-orb-hairline bg-orb-subtle px-4 py-3.5 orb-small text-orb-secondary">
          Chat logs are kept for <span className="orb-small-medium text-orb-ink">{days} days</span> on KGT’s server, then permanently removed with their messages.
          A conversation copy saved on a lead is redacted on the same schedule — after {days} days the transcript is cleared, while the lead’s contact details
          and status are kept as your business record. This period is fixed and managed by KGT.
        </div>
        <div className="rounded-[10px] bg-orb-subtle px-3.5 py-3 orb-small text-orb-secondary">
          Want your chat data stored on your own server instead? <span className="orb-small-medium text-orb-ink">Contact the team</span> and we’ll set that up.
        </div>
        {settings?.lastPurgeAt && (
          <p className="orb-small text-orb-tertiary">
            Last purge: {new Date(settings.lastPurgeAt).toLocaleString()}{settings.lastPurgedCount != null ? ` · ${settings.lastPurgedCount} removed` : ''}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-orb-hairline pt-5">
          <Button size="md" variant="secondary" onClick={runPreview} disabled={purging}>Preview what would be deleted</Button>
          {preview && (preview.eligible > 0
            ? <Button size="md" variant="secondary" onClick={runPurge} disabled={purging}>Delete {preview.eligible} now</Button>
            : <span className="orb-small text-orb-secondary">Nothing to purge — no conversations older than {days} days.</span>)}
        </div>
        {preview?.eligible > 0 && (
          <div className="flex items-start gap-2 rounded-[10px] bg-orb-subtle px-3.5 py-3">
            <span className="mt-[5px] block size-2.5 shrink-0 rounded-full bg-orb-yellow" aria-hidden="true" />
            <p className="orb-small text-orb-secondary">{preview.eligible} conversation(s) last active before {new Date(preview.cutoff).toLocaleDateString()} would be permanently deleted, along with their messages.</p>
          </div>
        )}
      </div>
      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </Card>
  );
}
