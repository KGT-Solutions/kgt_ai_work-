import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, Button, Pill, Segmented, Toast, IconPen, IconUpload } from '..';
import { useSession } from '../../shell/DashboardShell';

// Improvements: conversations where a bot genuinely missed (GET /improvements) —
// a reply under the matching-confidence floor, or one with no knowledge-base
// answer at all. Each miss lists the question that caused it, with "add to
// knowledge" shortcuts (onAddText / onAddUpload) that jump to the Documents
// section's Write / Upload drawers. Page-local (not shared across pages), so it
// reads via ws directly with its own pagination rather than a shared hook.

const BOT_FILTERS = [{ value: 'all', label: 'All bots' }, { value: 'support', label: 'Support' }, { value: 'sales', label: 'Sales' }];
const BOT_LABEL = { support: 'Support', sales: 'Sales' };
const MISS_REASONS = {
  outage: { label: 'AI unavailable', tone: 'neutral' },
  budget: { label: 'Budget reached', tone: 'neutral' },
  partial: { label: 'Partly answered', tone: 'yellow' }
};
const pct = (c) => `${Math.round((c || 0) * 100)}%`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const shortId = (id) => String(id || '').slice(0, 8);
const fmtTime = (at) => { try { return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const fmtDateTime = (at) => { try { return new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };

function WeakAnswer({ item, onAddText, onAddUpload }) {
  const [menu, setMenu] = useState(false);
  const reason = MISS_REASONS[item.missReason];
  return (
    <li className="rounded-lg border border-orb-hairline bg-orb-subtle px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 orb-small-strong text-orb-ink">
          {item.question || <span className="font-normal italic text-orb-tertiary">Question not recorded</span>}
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          {reason && <Pill tone={reason.tone}>{reason.label}</Pill>}
          <Pill tone="yellow"><span className="tabular-nums">{pct(item.confidence)}</span></Pill>
        </div>
      </div>

      {item.missReason === 'partial' ? (
        <p className="mt-1 orb-small text-orb-ink">
          Missing from your documents: <span className="font-medium">{item.missingInfo || 'part of this question'}</span>
        </p>
      ) : reason && (
        <p className="mt-1 orb-small text-orb-tertiary">
          {item.missReason === 'outage'
            ? 'Not a content gap: the AI service was down when this was asked.'
            : 'Not a content gap: your monthly AI budget was used up when this was asked.'}
        </p>
      )}

      <p className="mt-1 line-clamp-2 orb-small text-orb-secondary">
        {!item.answered && <span className="mr-1 text-orb-ink">No answer given ·</span>}
        {item.answer}
      </p>

      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <p className="orb-small text-orb-tertiary">{BOT_LABEL[item.botType] || 'Bot'} · {fmtTime(item.at)}</p>
        <div className="ml-auto flex items-center gap-1.5">
          {menu ? (
            <>
              <span className="orb-small text-orb-tertiary">Add to knowledge:</span>
              <Button size="sm" onClick={() => { setMenu(false); onAddText?.(item.question); }}><IconPen size={14} /> Text</Button>
              <Button size="sm" onClick={() => { setMenu(false); onAddUpload?.(); }}><IconUpload size={14} /> Upload</Button>
              <Button size="sm" onClick={() => setMenu(false)}>Cancel</Button>
            </>
          ) : (
            <Button size="sm" onClick={() => setMenu(true)} aria-label="Add this to your knowledge"><IconPen size={14} /> Edit</Button>
          )}
        </div>
      </div>
    </li>
  );
}

function ImprovementCard({ session, onAddText, onAddUpload }) {
  return (
    <li className="rounded-xl border border-orb-hairline bg-orb-white">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4">
        <span className="orb-code text-orb-tertiary">{shortId(session.id)}</span>
        <span className="truncate orb-body-strong text-orb-ink">{session.visitorName || 'Visitor'}</span>
        {BOT_LABEL[session.botType] && <Pill tone="neutral">{BOT_LABEL[session.botType]}</Pill>}
        <Pill tone="yellow">Lowest {pct(session.lowest)}</Pill>
        <span className="ml-auto orb-small text-orb-tertiary">{fmtDateTime(session.lastWeakAt)}</span>
      </div>
      <p className="px-4 pt-1 orb-small text-orb-tertiary">
        {plural(session.weakAnswers, 'missed answer')} in this conversation
        {session.weak.length < session.weakAnswers && ` (latest ${session.weak.length} shown)`}
      </p>
      <ul className="flex flex-col gap-2 p-4">
        {session.weak.map((w) => <WeakAnswer key={w.id} item={w} onAddText={onAddText} onAddUpload={onAddUpload} />)}
      </ul>
    </li>
  );
}

export default function ImprovementsSection({ onAddText, onAddUpload }) {
  const { ws } = useSession();
  const [botFilter, setBotFilter] = useState('all');
  const [data, setData] = useState(null); // { below, totalSessions, totalWeakAnswers, sessions, nextPage }
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(() => {
    const id = ++latest.current;
    setData(null); setError('');
    ws.listImprovements({ botType: botFilter })
      .then((res) => { if (id === latest.current) setData(res); })
      .catch((e) => { if (id === latest.current) setError(e.message || 'Could not load improvements.'); });
  }, [ws, botFilter]);

  useEffect(() => { load(); }, [load]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await ws.listImprovements({ botType: botFilter, page: data.nextPage });
      setData((d) => ({ ...res, sessions: [...d.sessions, ...res.sessions.filter((s) => !d.sessions.some((x) => x.id === s.id))] }));
    } catch (e) {
      setError(e.message || 'Could not load more.');
    } finally {
      setLoadingMore(false);
    }
  };

  const below = data?.below ?? 0.4;

  return (
    <Card
      title="Answers to improve"
      subtitle={data
        ? `${plural(data.totalSessions, 'conversation')} · ${plural(data.totalWeakAnswers, 'missed answer')} (no answer from your documents, or under ${pct(below)} confidence)`
        : 'Loading…'}
      headerRight={<Segmented options={BOT_FILTERS} value={botFilter} onChange={setBotFilter} ariaLabel="Filter by bot" />}
    >
      {error ? (
        <p className="rounded-lg bg-orb-yellow px-3 py-2 orb-small text-orb-ink">{error}</p>
      ) : !data ? (
        <div className="h-32 animate-pulse rounded-xl bg-orb-subtle" />
      ) : data.sessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-orb-light-grey bg-orb-subtle p-6 text-center orb-body text-orb-secondary">
          Nothing to improve right now. When a bot can&apos;t answer from your documents, or answers with less than {pct(below)} confidence, the conversation shows up here with the question it struggled with.
        </div>
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {data.sessions.map((s) => <ImprovementCard key={s.id} session={s} onAddText={onAddText} onAddUpload={onAddUpload} />)}
          </ul>
          {data.nextPage != null && (
            <div className="mt-4 flex justify-center">
              <Button size="md" disabled={loadingMore} onClick={loadMore}>{loadingMore ? 'Loading…' : 'Load older conversations'}</Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
