import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Toast } from '..';
import { useSession } from '../../shell/DashboardShell';
import ConversationList from './ConversationList';
import ConversationDetail from './ConversationDetail';
import { SIM_SESSIONS, SIM_COUNTS, SIM_DETAILS } from './simData';

// Real mode for the Conversations page: the left list + right detail wired to
// the Sessions API (ws.listSessions → GET /sessions, ws.getSession →
// GET /sessions/:id). React Query handles caching, cursor paging and the
// pending-summary polling. The mock-only parts of the design (per-message
// source, annotation boxes, "correct this answer", Booked/Ticket/Person pills,
// language/path/cost meta) have no backing API — see docs/ORB_NON_API_DATA.md —
// so they are simply left out here.

const botLabel = (b) => (b === 'sales' ? 'Sales bot' : b === 'support' ? 'Support bot' : 'Bot');
const plural = (n) => `${n} ${n === 1 ? 'message' : 'messages'}`;

const fmtTime = (iso) => {
  try { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase(); } catch { return ''; }
};
const fmtDateTime = (iso) => {
  try { return new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return ''; }
};

// The AI summary's first line is "Intent: …" (services/leads.js); fall back to
// the first non-empty line.
const intentLine = (summary) => {
  const lines = String(summary || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const intent = lines.find((l) => /^intent:/i.test(l)) || lines[0] || '';
  return intent.replace(/^intent:\s*/i, '');
};

const visitorLabel = (s) => s?.leads?.[0]?.email || s?.externalUserId || 'Anonymous visitor';

// Only lead status is available; the other pill types (Booked/Ticket/Person)
// have no API, so they stay in Dummy mode.
const leadPills = (leads) => {
  if (!leads?.length) return [];
  const l = leads[0];
  return l.status === 'CONTACTED' ? [{ label: 'Lead · Contacted', tone: 'tint' }] : [{ label: 'New lead', tone: 'yellow' }];
};

export default function RealConversations({ botType = 'all', className = '' }) {
  const { ws } = useSession(); // provided by OrbSessionProvider (orbLayout)
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState(null); // 'summarize' | 'pause' | 'export'
  const [toast, setToast] = useState(null);
  const [simMut, setSimMut] = useState({}); // id -> { pausedAt?, summary?, summarizedAt?, summaryStatus? } (sim-mode local edits)

  // Per-bot conversation counts for the toolbar.
  const counts = useQuery({ queryKey: ['orb-session-counts'], queryFn: () => ws.sessionCounts() });

  // List — cursor paging; refetch while any summary is still being written.
  const list = useInfiniteQuery({
    queryKey: ['orb-sessions', botType],
    queryFn: ({ pageParam }) => ws.listSessions({ botType, cursor: pageParam }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: (query) => {
      const pages = query.state.data?.pages;
      const pending = pages?.some((p) => p.sessions?.some((s) => s.summaryStatus === 'pending'));
      return pending ? 8000 : false;
    }
  });

  const realSessions = useMemo(() => list.data?.pages.flatMap((p) => p.sessions) ?? [], [list.data]);
  // Fall back to simulated, API-shaped data when the backend has no sessions, so
  // the wired Real-mode UI can be previewed with content.
  const usingSim = !list.isLoading && !list.isError && realSessions.length === 0;
  const sessions = usingSim ? SIM_SESSIONS : realSessions;

  // Keep a valid selection: default to the first session once loaded, and reset
  // when the bot filter changes the set.
  useEffect(() => {
    if (!sessions.length) { setSelectedId(null); return; }
    if (!sessions.some((s) => s.id === selectedId)) setSelectedId(sessions[0].id);
  }, [sessions]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selected conversation — poll while its summary is still being written.
  const detail = useQuery({
    queryKey: ['orb-session', selectedId],
    queryFn: () => ws.getSession(selectedId),
    enabled: !!selectedId && !usingSim, // sim detail comes from SIM_DETAILS, not the API
    refetchInterval: (query) => (query.state.data?.summaryStatus === 'pending' ? 4000 : false)
  });

  const items = sessions.map((s) => ({
    id: s.id,
    name: visitorLabel(s),
    time: fmtTime(s.lastMessageAt || s.startedAt),
    text: s.summaryStatus === 'pending' ? 'Summary being written…' : (intentLine(s.summary) || 'No summary yet'),
    meta: `${botLabel(s.botType)} · ${plural(s.messageCount)}`,
    pills: leadPills(s.leads)
  }));

  const listHeader = list.isLoading ? 'Loading…'
    : list.isError ? 'Could not load conversations'
    : `${sessions.length}${list.hasNextPage ? '+' : ''} conversations · newest first`;
  const footerNote = list.isFetchingNextPage ? 'Loading…' : `Showing ${sessions.length}`;

  const d = usingSim
    ? (selectedId ? { ...SIM_DETAILS[selectedId], ...(simMut[selectedId] || {}) } : null)
    : detail.data;

  // Refresh the open session and the list (counts come from the list too).
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['orb-session', selectedId] });
    qc.invalidateQueries({ queryKey: ['orb-sessions'] });
  };

  const summarize = async () => {
    if (usingSim) {
      setSimMut((m) => ({ ...m, [selectedId]: { ...m[selectedId], summary: 'Intent: (simulated summary)\nOutcome: generated for preview.', summarizedAt: new Date().toISOString(), summaryStatus: 'done' } }));
      setToast({ message: 'Simulated summary written.' });
      return;
    }
    setBusy('summarize');
    try { await ws.summarizeSession(selectedId); refresh(); }
    catch (e) { setToast({ message: e.message || 'Could not summarize.' }); } finally { setBusy(null); }
  };
  const togglePause = async () => {
    if (usingSim) {
      setSimMut((m) => {
        const cur = m[selectedId]?.pausedAt !== undefined ? m[selectedId].pausedAt : SIM_DETAILS[selectedId]?.pausedAt;
        return { ...m, [selectedId]: { ...m[selectedId], pausedAt: cur ? null : new Date().toISOString() } };
      });
      return;
    }
    setBusy('pause');
    try { await (d.pausedAt ? ws.resumeSession(selectedId) : ws.pauseSession(selectedId)); refresh(); }
    catch (e) { setToast({ message: e.message || 'Could not update the conversation.' }); } finally { setBusy(null); }
  };
  const exportOne = () => {
    if (usingSim) { setToast({ message: 'Simulated data — export is disabled in the demo.' }); return; }
    try { ws.exportSessionCsv(selectedId); } catch (e) { setToast({ message: e.message }); }
  };
  const exportAll = async () => {
    if (usingSim) { setToast({ message: 'Simulated data — export is disabled in the demo.' }); return; }
    setBusy('export');
    try { await ws.exportSessionsCsv({ botType }); }
    catch (e) { setToast({ message: e.message || 'Could not export.' }); } finally { setBusy(null); }
  };

  const actions = d && (
    <>
      {!d.summary && d.summaryStatus !== 'pending' && (
        <Button onClick={summarize} disabled={busy === 'summarize'}>{busy === 'summarize' ? 'Summarizing…' : 'Summarize with AI'}</Button>
      )}
      <Button onClick={togglePause} disabled={busy === 'pause'}>{busy === 'pause' ? 'Saving…' : d.pausedAt ? 'Resume bot' : 'Pause'}</Button>
      <Button onClick={exportOne}>Export</Button>
    </>
  );

  const convo = d && {
    name: visitorLabel(d),
    pills: [...leadPills(d.leads), ...(d.pausedAt ? [{ label: 'Paused', tone: 'yellow' }] : [])],
    meta: `${fmtDateTime(d.startedAt)} · ${plural(d.messageCount)} · ${botLabel(d.botType)}`,
    summary: d.summary || '',
    summaryMeta: d.summarizedAt ? `written ${fmtDateTime(d.summarizedAt)}` : (d.summaryStatus === 'pending' ? 'being written…' : ''),
    messages: (d.messages || []).map((m) => (m.role === 'user'
      ? { role: 'visitor', text: m.content, time: fmtTime(m.createdAt) }
      : { role: 'orb', text: m.content })),
    footer: 'Phone numbers are masked here. Full details are in Leads & bookings, visible to your team only.',
    actions
  };

  const c = usingSim ? SIM_COUNTS : counts.data;
  const countsText = c ? `Sales ${c.sales ?? 0} · Support ${c.support ?? 0}` : 'Conversations';

  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="orb-small text-orb-secondary">{countsText}</p>
        <Button size="md" variant="secondary" onClick={exportAll} disabled={busy === 'export' || !sessions.length}
          className={busy === 'export' || !sessions.length ? 'opacity-45' : ''}>
          {busy === 'export' ? 'Exporting…' : 'Export CSV'}
        </Button>
      </div>
    <div className="grid min-h-[560px] grid-cols-1 overflow-hidden rounded-2xl border border-orb-hairline bg-orb-white lg:h-[calc(100vh-288px)] lg:grid-cols-[380px_1fr]">
      <ConversationList
        header={listHeader}
        items={items}
        selectedId={selectedId}
        onSelect={setSelectedId}
        footerNote={footerNote}
        onLoadMore={list.hasNextPage ? () => list.fetchNextPage() : undefined}
        className="border-b border-orb-hairline lg:border-b-0 lg:border-r"
      />
      {detail.isLoading ? (
        <div className="flex items-center justify-center p-10 orb-body text-orb-secondary">Loading conversation…</div>
      ) : detail.isError ? (
        <div className="flex items-center justify-center p-10 orb-body text-orb-ink">{detail.error?.message || 'Could not load this conversation.'}</div>
      ) : convo ? (
        <ConversationDetail convo={convo} />
      ) : (
        <div className="flex items-center justify-center p-10 orb-body text-orb-secondary">
          {list.isLoading ? 'Loading…' : 'No conversations yet.'}
        </div>
      )}
    </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
