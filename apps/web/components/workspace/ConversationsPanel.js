import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardHeader, EmptyState, Input, Segmented, Skeleton, Spinner, cx } from '../ui';
import { useToast } from '../ui/toast';
import { IconArrowLeft, IconChat, IconDocs, IconSearch } from '../ui/icons';
import { BOTS, Transcript } from './ConversationParts';
import {
  EscalatedBadge, LeadBadges, PausedBadge, SessionInfo, VoiceBadge, shortId, useSessionRecord, visitorLabel
} from './SessionDetails';
import RetentionSettings from './RetentionSettings';

// Conversations: every visitor's chat, each in its own space. First you pick
// an agent (Sales or Support, each with its chat count), then a visitor
// from that agent's list. Opening a chat shows the transcript with its session
// on the right: the session ID, when it ran, pause/resume, the lead, and the
// AI summary, written only when someone clicks "Summarize with AI"
// (services/chatSessions.js on the API).
//
// Where you are is held by the parent (the client dashboard keeps it in the
// URL: ?agent=sales&session=<id>), so a handoff alert's link, the back button
// and a refresh land on the same chat:
//   agent    'sales' | 'support' | null (the agent picker)
//   openId   the open chat's session id, or null
//   onNavigate({ agent, session })

const AGENTS = [
  { botType: 'sales', title: 'Sales agent', blurb: 'Visitors who talked to your Sales bot.' },
  { botType: 'support', title: 'Support agent', blurb: 'Visitors who talked to your Support bot.' }
];
const agentFor = (botType, bots = ['support', 'sales']) => AGENTS.find((a) => a.botType === botType && bots.includes(a.botType)) || null;
const STATUS_FILTERS = [{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'paused', label: 'Paused' }];
const ESCALATED_FILTERS = [{ value: 'all', label: 'All' }, { value: 'yes', label: 'Escalated' }, { value: 'no', label: 'Not escalated' }];
const when = (s) => new Date(s.lastMessageAt || s.startedAt).toLocaleString();

// One visitor in the list; opens their chat.
function ConversationRow({ session, name, onOpen }) {
  const bot = BOTS[session.botType];
  const email = session.leads?.[0]?.email || null;
  return (
    <li>
      <button type="button" onClick={() => onOpen(session.id)}
        className="w-full rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-left transition hover:border-white/[0.12] hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/40">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-fg-3">{shortId(session.id)}</span>
          <span className="min-w-0 truncate text-sm font-medium text-fg">
            {name}
            {email && <span className="ml-2 font-normal text-fg-3">· {email}</span>}
          </span>
          {bot && <Badge tone={bot.tone}>{bot.label}</Badge>}
          <LeadBadges leads={session.leads} />
          <EscalatedBadge session={session} />
          <VoiceBadge session={session} />
          <PausedBadge session={session} />
          <span className="ml-auto shrink-0 text-xs text-fg-3">{when(session)} · {session.messageCount} messages</span>
        </div>
      </button>
    </li>
  );
}

// One visitor's own space: the chat on the left, its session on the right.
function ConversationView({ ws, sessionId, onBack }) {
  const { session, setSession, error, reload } = useSessionRecord(ws, sessionId);
  const agent = agentFor(session?.botType);

  return (
    <div className="space-y-4">
      <Button size="sm" variant="ghost" onClick={() => onBack(session?.botType || null)}>
        <IconArrowLeft className="h-4 w-4" /> {agent ? `All ${agent.title.toLowerCase()} conversations` : 'All conversations'}
      </Button>
      {error ? (
        <Card><div className="p-5 text-[13px] text-rose-300">{error}</div></Card>
      ) : !session ? (
        <Skeleton className="h-96" />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Card>
            <CardHeader icon={<IconChat className="h-4 w-4" />} title={visitorLabel(session)}
              description={`Session ${shortId(session.id)} · ${session.messageCount} messages · ${when(session)}`} />
            <div className="p-5">
              <Transcript messages={session.messages} showMeta tenantId={session.tenantId} className="max-h-[70vh]" />
            </div>
          </Card>
          <aside className="lg:sticky lg:top-4" aria-label="Session">
            <SessionInfo ws={ws} session={session} setSession={setSession} reload={reload} />
          </aside>
        </div>
      )}
    </div>
  );
}

// The visitor list for the chosen agent (Sales or Support): search, filters,
// "load older" paging and a CSV export of what's listed.
function AgentSection({ ws, agent, onOpen, onBack }) {
  const toast = useToast();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState(''); // debounced
  const [status, setStatus] = useState('all');
  const [escalated, setEscalated] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sessions, setSessions] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const filters = { botType: agent.botType, status, escalated, q: search, from, to };
  const load = useCallback(() => {
    const id = ++latest.current;
    return ws.listSessions({ botType: agent.botType, status, escalated, q: search, from, to }).then((res) => {
      if (id !== latest.current) return;
      setSessions(res.sessions);
      setNextCursor(res.nextCursor);
    });
  }, [ws, agent.botType, status, escalated, search, from, to]);

  useEffect(() => {
    setSessions(null);
    load().catch((e) => toast.error(e.message));
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await ws.listSessions({ ...filters, cursor: nextCursor });
      setSessions((list) => [...list, ...res.sessions.filter((s) => !list.some((x) => x.id === s.id))]);
      setNextCursor(res.nextCursor);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoadingMore(false);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await ws.exportSessionsCsv(filters);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setExporting(false);
    }
  };

  const filtered = status !== 'all' || escalated !== 'all' || !!search || !!from || !!to;

  return (
    <div className="space-y-4">
      <Button size="sm" variant="ghost" onClick={onBack}><IconArrowLeft className="h-4 w-4" /> All agents</Button>
      <Card>
        <CardHeader icon={<IconChat className="h-4 w-4" />} title={agent.title} description={agent.blurb}
          action={<Button size="sm" variant="secondary" loading={exporting} onClick={exportCsv}><IconDocs className="h-4 w-4" /> Export CSV</Button>} />
        <div className="space-y-3 border-b border-white/[0.06] px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented label="Filter by status" options={STATUS_FILTERS} value={status} onChange={setStatus} />
            <Segmented label="Filter by escalation" options={ESCALATED_FILTERS} value={escalated} onChange={setEscalated} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[14rem] flex-1">
              <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-3" />
              <Input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by email, message or summary…" className="pl-9" aria-label="Search conversations" />
            </div>
            <label className="flex items-center gap-1.5 text-[12.5px] text-fg-3">From
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-[9.5rem]" aria-label="From date" />
            </label>
            <label className="flex items-center gap-1.5 text-[12.5px] text-fg-3">To
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-[9.5rem]" aria-label="To date" />
            </label>
          </div>
        </div>
        <div className="p-5">
          {!sessions ? <Skeleton className="h-24" /> : sessions.length === 0 ? (
            <EmptyState icon={<IconChat className="h-5 w-5" />} title={filtered ? 'No conversations match these filters' : `No ${agent.title.toLowerCase()} conversations yet`}>
              {filtered ? 'Try a different search, a wider date range, or set the filters back to “All”.' : 'When a visitor chats with this bot, their conversation shows up here.'}
            </EmptyState>
          ) : (
            <>
              <ul className="space-y-2">
                {sessions.map((s, i) => <ConversationRow key={s.id} session={s} name={`Visitor ${i + 1}`} onOpen={onOpen} />)}
              </ul>
              {nextCursor && (
                <div className="mt-4 flex justify-center">
                  <Button variant="ghost" size="sm" loading={loadingMore} onClick={loadMore}>Load older conversations</Button>
                </div>
              )}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}

// The agent picker: one clickable card per agent with its chat count.
function AgentPicker({ counts, onPick, bots }) {
  const agents = AGENTS.filter((a) => bots.includes(a.botType));
  return (
    <div className={cx('grid gap-4', agents.length > 1 && 'sm:grid-cols-2')}>
      {agents.map((agent) => {
        const bot = BOTS[agent.botType];
        const n = counts?.[agent.botType];
        return (
          <button key={agent.botType} type="button" onClick={() => onPick(agent.botType)}
            className="group flex flex-col gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5 text-left transition hover:border-white/[0.14] hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/40">
            <div className="flex items-center justify-between gap-2">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-brand-300">
                <IconChat className="h-5 w-5" />
              </span>
              {bot && <Badge tone={bot.tone}>{bot.label}</Badge>}
            </div>
            <div>
              <h3 className="text-base font-semibold text-fg">{agent.title}</h3>
              <p className="mt-0.5 text-[13px] text-fg-3">{agent.blurb}</p>
            </div>
            <p className="mt-auto text-sm text-fg-2">
              {counts == null
                ? <span className="inline-flex items-center gap-2 text-fg-3"><Spinner className="h-3.5 w-3.5" /> Counting…</span>
                // Counted per conversation (one visitor can start several), so "chats".
                : <><span className="text-lg font-semibold text-fg">{n}</span> {n === 1 ? 'chat' : 'chats'}</>}
            </p>
          </button>
        );
      })}
    </div>
  );
}

// bots: the deployed bots (the client dashboard passes them); omitted — the
// staff console — means both. A bot that isn't deployed keeps its past
// conversations, just out of sight until it's added back.
export default function ConversationsPanel({ ws, agent = null, openId = null, onNavigate, bots = ['support', 'sales'] }) {
  const toast = useToast();
  const [counts, setCounts] = useState(null);
  const active = agentFor(agent, bots);

  useEffect(() => {
    ws.sessionCounts().then(setCounts).catch((e) => toast.error(e.message));
  }, [ws]); // eslint-disable-line react-hooks/exhaustive-deps

  if (openId) {
    return <ConversationView ws={ws} sessionId={openId} onBack={(botType) => onNavigate({ agent: botType || agent, session: null })} />;
  }
  if (active) {
    return <AgentSection ws={ws} agent={active}
      onOpen={(id) => onNavigate({ agent: active.botType, session: id })}
      onBack={() => onNavigate({ agent: null, session: null })} />;
  }
  return (
    <div className="space-y-6">
      <AgentPicker counts={counts} bots={bots} onPick={(botType) => onNavigate({ agent: botType, session: null })} />
      <RetentionSettings ws={ws} />
    </div>
  );
}
