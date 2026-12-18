import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Card, Button, Pill, Field, Input, Checkbox, Toast, IconGlobe, cx } from '..';
import { QK, useCrawlSource, useCrawlRuns } from '../queries';
import { useSession } from '../../shell/DashboardShell';

// Full-site sitemap sync (Feature 2). Set the website to keep in sync, optionally
// enable the weekly background refresh, run a sync on demand, and review the
// change report (added / updated / removed / unchanged / errors) for each run.
// Orb translation of the dashboard SitemapSync; reads via the shared hooks and
// invalidates QK.crawlSource / QK.crawlRuns after a save or sync.

// Must match CRAWL_CONSENT_STATEMENT (apps/api/src/services/shared/crawlConsent.js).
const CRAWL_CONSENT_TEXT =
  'I am an authorized representative and legally permit the KGT Solutions AI crawler to access and extract content from this domain.';

const RUN_TONE = { completed: 'tint', failed: 'yellow' };
const PAGE_TONE = { added: 'tint', updated: 'blue', removed: 'yellow', unchanged: 'neutral', error: 'yellow', skipped: 'outline' };
const fmtDate = (d) => { if (!d) return '—'; try { return new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return String(d); } };

function CountPill({ n, tone, label }) {
  if (!n) return null;
  return <Pill tone={tone}><span className="tabular-nums">{n}</span>&nbsp;{label}</Pill>;
}

export default function WebsiteSyncSection() {
  const { ws } = useSession();
  const qc = useQueryClient();
  const { data: source, isLoading: sourceLoading } = useCrawlSource();
  const { data: runs, isLoading: runsLoading } = useCrawlRuns();

  const [url, setUrl] = useState('');
  const [weekly, setWeekly] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState(null);
  const [openRunId, setOpenRunId] = useState(null);
  const [runDetail, setRunDetail] = useState(null); // { id, report }

  // Adopt the saved source once it loads (and when it changes after a sync).
  useEffect(() => {
    if (source) { setUrl(source.url || ''); setWeekly(!!source.weeklyEnabled); }
  }, [source]);

  const save = async () => {
    setSaving(true);
    try {
      await ws.saveCrawlSource({ url: url.trim(), weeklyEnabled: weekly });
      qc.invalidateQueries({ queryKey: QK.crawlSource });
      setToast({ message: 'Website sync settings saved.' });
    } catch (e) {
      setToast({ message: e.message || 'Could not save settings.' });
    } finally {
      setSaving(false);
    }
  };

  const syncNow = async () => {
    if (!url.trim()) { setToast({ message: 'Enter your website address first.' }); return; }
    if (!authorized && !source?.url) { setToast({ message: 'Tick the authorization box to continue.' }); return; }
    setSyncing(true);
    try {
      const run = await ws.syncCrawlSource({ url: url.trim(), authorized });
      const c = run?.report?.counts || run || {};
      setToast({ message: `Sync complete — ${run.pagesAdded ?? c.added ?? 0} added, ${run.pagesUpdated ?? c.updated ?? 0} updated, ${run.pagesRemoved ?? c.removed ?? 0} removed.` });
      qc.invalidateQueries({ queryKey: QK.crawlSource });
      qc.invalidateQueries({ queryKey: QK.crawlRuns });
      qc.invalidateQueries({ queryKey: QK.documents });
      qc.invalidateQueries({ queryKey: QK.readiness });
    } catch (e) {
      setToast({ message: e.message || 'Sync failed.' });
    } finally {
      setSyncing(false);
    }
  };

  const toggleRun = async (id) => {
    if (openRunId === id) { setOpenRunId(null); return; }
    setOpenRunId(id);
    setRunDetail(null);
    try { setRunDetail(await ws.getCrawlRun(id)); } catch (e) { setToast({ message: e.message || 'Could not load run.' }); }
  };

  const busy = saving || syncing;

  return (
    <div className="flex flex-col gap-3 lg:gap-7">
      <Card title="Full-site website sync" subtitle="Discover every page from your site's sitemap, import them, and keep them up to date — with a change report for each run.">
        <div className="flex flex-col gap-4">
          <Field label="Website" helper="We read your sitemap.xml (and robots.txt) to find pages across the whole site, then import each as a document. Same-domain only.">
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-orb-tertiary"><IconGlobe size={16} /></span>
              <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" className="pl-9 lg:pl-9" disabled={busy} />
            </div>
          </Field>

          <Checkbox checked={weekly} onChange={(e) => setWeekly(e.target.checked)}>
            Automatically re-sync this site once a week
          </Checkbox>

          {!source?.url && (
            <Checkbox checked={authorized} onChange={(e) => setAuthorized(e.target.checked)}>{CRAWL_CONSENT_TEXT}</Checkbox>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button size="md" disabled={busy} onClick={save}>{saving ? 'Saving…' : 'Save settings'}</Button>
            <Button size="md" variant="primary" disabled={busy || !url.trim()} className={busy ? 'opacity-45' : ''} onClick={syncNow}>
              {syncing ? 'Syncing — up to a minute…' : 'Sync now'}
            </Button>
            {!sourceLoading && source && (
              <span className="orb-small text-orb-secondary">
                Last run: {fmtDate(source.lastRunAt)}{source.lastStatus ? ` · ${source.lastStatus}` : ''}
              </span>
            )}
          </div>
        </div>
      </Card>

      <Card title="Change reports" subtitle="What changed on each sync — pages added, updated, removed, unchanged and any errors.">
        {runsLoading ? (
          <div className="flex flex-col gap-2">{[0, 1].map((i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-orb-subtle" />)}</div>
        ) : !runs || runs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-orb-light-grey bg-orb-subtle p-6 text-center orb-body text-orb-secondary">
            No syncs yet. Run a sync above to build your first change report.
          </div>
        ) : (
          <ul className="divide-y divide-orb-hairline overflow-hidden rounded-xl border border-orb-hairline">
            {runs.map((run) => (
              <li key={run.id}>
                <button type="button" onClick={() => toggleRun(run.id)} aria-expanded={openRunId === run.id} className="w-full px-4 py-3 text-left transition-colors hover:bg-orb-subtle">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={RUN_TONE[run.status] || 'neutral'}>{run.status}</Pill>
                    <span className="orb-body-strong text-orb-ink">{fmtDate(run.startedAt)}</span>
                    <span className="orb-small text-orb-tertiary">{run.trigger === 'scheduled' ? 'weekly' : 'manual'}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <CountPill n={run.pagesAdded} tone="tint" label="added" />
                    <CountPill n={run.pagesUpdated} tone="blue" label="updated" />
                    <CountPill n={run.pagesRemoved} tone="yellow" label="removed" />
                    <CountPill n={run.pagesUnchanged} tone="neutral" label="unchanged" />
                    <CountPill n={run.errorsCount} tone="yellow" label="errors" />
                  </div>
                </button>
                {openRunId === run.id && <RunDetail detail={runDetail} />}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}

function RunDetail({ detail }) {
  const pages = useMemo(() => detail?.report?.pages || [], [detail]);
  if (!detail) return <div className="border-t border-orb-hairline px-4 py-3 orb-small text-orb-secondary">Loading run…</div>;
  if (detail?.report?.error) return <div className="border-t border-orb-hairline px-4 py-3 orb-small text-orb-ink">{detail.report.error}</div>;
  if (!pages.length) return <div className="border-t border-orb-hairline px-4 py-3 orb-small text-orb-secondary">No page-level detail for this run.</div>;
  return (
    <div className="border-t border-orb-hairline px-4 py-3">
      <ul className="max-h-72 space-y-1 overflow-auto orb-small">
        {pages.map((p, i) => (
          <li key={i} className="flex items-center gap-2">
            <Pill tone={PAGE_TONE[p.status] || 'neutral'}>{p.status}</Pill>
            {p.url ? (
              <a href={p.url} target="_blank" rel="noreferrer" className={cx('min-w-0 flex-1 truncate text-orb-ink underline-offset-2 hover:underline')} title={p.url}>{p.title || p.url}</a>
            ) : (
              <span className="min-w-0 flex-1 truncate text-orb-secondary">{p.error || p.title || '—'}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
