import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, ButtonLink, CopyButton, Skeleton, Spinner } from '../ui';
import { useToast } from '../ui/toast';
import { IconDocs, IconMail, IconSpark, IconX } from '../ui/icons';
import { BOTS, SummaryText, TranscriptToggle } from './ConversationParts';

// One conversation's session: its id, when it ran, whether the bot is still
// replying, the AI summary and any lead. Shown to the right of the chat in
// Conversations, and in a drawer from Leads and Improvements.
//
// The AI summary is written only when someone asks for it ("Summarize with
// AI", POST /sessions/:id/summarize): each one is an AI request billed to the
// tenant, so chats nobody needs summarized cost nothing. A chat that produced
// a lead already has one (written at capture for the lead alert email).

export const shortId = (id) => `#${String(id).slice(0, 8)}`;

export function visitorLabel(session) {
  if (session.leads?.length) return session.leads[0].email;
  if (session.externalUserId) return session.externalUserId;
  return 'Anonymous visitor';
}

export function LeadBadges({ leads }) {
  if (!leads?.length) return null;
  const waiting = leads.some((l) => l.status === 'NEW');
  return <Badge tone={waiting ? 'warning' : 'success'} dot={waiting}>{waiting ? 'Lead · New' : 'Lead · Contacted'}</Badge>;
}

// A paused conversation gets no bot replies. 'spam' = auto-paused by the spam
// guardrail; 'manual' = a person paused it from the dashboard.
export function PausedBadge({ session }) {
  if (!session?.pausedAt) return null;
  return <Badge tone="danger" dot>{session.pauseReason === 'spam' ? 'Paused · spam' : 'Paused'}</Badge>;
}

// This conversation raised a ticket (was handed to a person). helpdeskSynced
// = it also opened a ticket in the connected helpdesk.
export function EscalatedBadge({ session }) {
  if (!session?.escalated) return null;
  return <Badge tone="warning">{session.helpdeskSynced ? 'Escalated · helpdesk' : 'Escalated'}</Badge>;
}

// At least one spoken (Speech-to-Speech) turn.
export function VoiceBadge({ session }) {
  if (!session?.hasVoice) return null;
  return <Badge tone="violet">Voice</Badge>;
}

/**
 * Loads one session (with its messages and leads) and, while its summary is
 * being written, checks back until it's in.
 */
export function useSessionRecord(ws, sessionId) {
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => ws.getSession(sessionId).then(setSession), [ws, sessionId]);

  useEffect(() => {
    setSession(null);
    setError('');
    load().catch((e) => setError(e.message));
  }, [load]);

  useEffect(() => {
    if (session?.summaryStatus !== 'pending') return undefined;
    const timer = setInterval(() => { load().catch(() => {}); }, 4000);
    return () => clearInterval(timer);
  }, [session?.summaryStatus, load]);

  return { session, setSession, error, reload: load };
}

function SummaryBody({ session }) {
  if (session.summaryStatus === 'pending') {
    return <p className="flex items-center gap-2 text-[13px] text-fg-3"><Spinner className="h-3.5 w-3.5" /> Writing the summary…</p>;
  }
  if (session.summary) return <SummaryText summary={session.summary} />;
  if (session.summaryStatus === 'failed') return <p className="text-[13px] text-fg-3">The summary couldn&apos;t be written. Try again in a moment.</p>;
  return null;
}

const Section = ({ title, action, children }) => (
  <section className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
    <div className="mb-2 flex items-center justify-between gap-2">
      <h4 className="text-[11px] font-medium uppercase tracking-[0.1em] text-fg-3">{title}</h4>
      {action}
    </div>
    {children}
  </section>
);

const Fact = ({ label, children }) => (
  <div className="flex items-baseline justify-between gap-3 text-[13px]">
    <dt className="shrink-0 text-fg-3">{label}</dt>
    <dd className="min-w-0 truncate text-right text-fg-2">{children}</dd>
  </div>
);

/**
 * The session panel: id, facts, pause/resume, on-demand AI summary, leads and
 * CSV export. `session` comes from useSessionRecord; `setSession` / `reload`
 * update it; onChanged tells the parent list something changed.
 */
export function SessionInfo({ ws, session, setSession, reload, onChanged = () => {} }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null); // lead id | 'summary' | 'pause' | 'export'
  // The summary stays hidden until the owner clicks "AI summary", even when one
  // is already stored (a lead's, or one written earlier).
  const [showSummary, setShowSummary] = useState(false);
  useEffect(() => { setShowSummary(false); }, [session.id]);
  const bot = BOTS[session.botType];
  const tooShort = (session.messageCount ?? 0) < 2;

  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const summarize = () => run('summary', async () => {
    setShowSummary(true);
    await ws.summarizeSession(session.id);
    setSession((s) => ({ ...s, summaryStatus: 'pending' }));
    onChanged();
  });

  // "AI summary": shows the stored summary if there is one (no AI call),
  // otherwise asks the AI to write it (one request, billed to the tenant).
  const openSummary = () => {
    if (session.summary || session.summaryStatus === 'pending') setShowSummary(true);
    else summarize();
  };

  // The pause endpoints return the session's own fields: merge them in, keep messages/leads.
  const togglePause = () => run('pause', async () => {
    const next = session.pausedAt ? await ws.resumeSession(session.id) : await ws.pauseSession(session.id);
    setSession((s) => ({ ...s, ...next }));
    onChanged();
  });

  const setLeadStatus = (lead, status) => run(lead.id, async () => {
    await ws.updateLeadStatus(lead.id, status);
    await reload();
    onChanged();
  });

  return (
    <div className="space-y-4">
      <Section title="Session">
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2">
          <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-fg" title="Session ID">{session.id}</code>
          <CopyButton value={session.id} />
        </div>
        <dl className="space-y-1.5">
          {bot && <Fact label="Bot"><Badge tone={bot.tone}>{bot.label}</Badge></Fact>}
          <Fact label="Visitor">{visitorLabel(session)}</Fact>
          <Fact label="Started">{new Date(session.startedAt).toLocaleString()}</Fact>
          {session.lastMessageAt && <Fact label="Last message">{new Date(session.lastMessageAt).toLocaleString()}</Fact>}
          <Fact label="Messages">{session.messageCount}</Fact>
          <Fact label="Status">{session.endedAt ? 'Visitor left the page' : 'Open'}</Fact>
        </dl>
      </Section>

      {tooShort ? null : !showSummary ? (
        <Button size="sm" variant="secondary" loading={busy === 'summary'} onClick={openSummary}
          title="Generate an AI summary of this chat">
          <IconSpark className="h-4 w-4 text-brand-300" /> AI summary
        </Button>
      ) : (
        <Section title="AI summary"
          action={(
            <div className="flex items-center gap-1">
              {session.summary && (
                <Button size="sm" variant="ghost" loading={busy === 'summary'} disabled={session.summaryStatus === 'pending'} onClick={summarize}>
                  Rewrite
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setShowSummary(false)} aria-label="Hide summary"><IconX className="h-4 w-4" /></Button>
            </div>
          )}>
          <SummaryBody session={session} />
          {session.summaryStatus === 'failed' && !session.summary && (
            <Button size="sm" variant="secondary" className="mt-2" loading={busy === 'summary'} onClick={summarize}>Try again</Button>
          )}
        </Section>
      )}

      <Section title="Bot">
        <p className="mb-3 text-[13px] text-fg-2">
          {session.pausedAt
            ? (session.pauseReason === 'spam' ? 'Auto-paused as spam. The bot has stopped replying.' : 'Paused. The bot has stopped replying.')
            : 'The bot is replying to this visitor.'}
        </p>
        <Button size="sm" variant={session.pausedAt ? 'primary' : 'secondary'} loading={busy === 'pause'} onClick={togglePause}>
          {session.pausedAt ? 'Resume bot' : 'Pause conversation'}
        </Button>
      </Section>

      {session.leads?.length > 0 && (
        <Section title="Lead">
          <ul className="space-y-2">
            {session.leads.map((lead) => {
              const contacted = lead.status === 'CONTACTED';
              return (
                <li key={lead.id} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <a href={`mailto:${lead.email}`} className="min-w-0 flex-1 truncate text-sm text-fg underline-offset-2 hover:underline">{lead.email}</a>
                    <Badge tone={contacted ? 'success' : 'warning'} dot={!contacted}>{contacted ? 'Contacted' : 'New'}</Badge>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <ButtonLink href={`mailto:${lead.email}`} size="sm"><IconMail className="h-4 w-4" /> Email</ButtonLink>
                    <Button size="sm" variant={contacted ? 'ghost' : 'secondary'} loading={busy === lead.id}
                      onClick={() => setLeadStatus(lead, contacted ? 'NEW' : 'CONTACTED')}>
                      {contacted ? 'Mark as new' : 'Mark contacted'}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <Button size="sm" variant="ghost" loading={busy === 'export'} onClick={() => run('export', () => ws.exportSessionCsv(session.id))}>
        <IconDocs className="h-4 w-4" /> Download this chat (CSV)
      </Button>
    </div>
  );
}

/** A session in a side drawer: its panel, then the transcript. Used by Leads and Improvements. */
export function SessionDrawer({ ws, sessionId, onClose, onChanged = () => {} }) {
  const { session, setSession, error, reload } = useSessionRecord(ws, sessionId);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Conversation">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <aside className="relative flex h-full w-full max-w-xl flex-col border-l border-white/[0.08] bg-panel shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-fg">Session <span className="font-mono">{shortId(sessionId)}</span></h3>
            <VoiceBadge session={session} />
            <PausedBadge session={session} />
          </div>
          <Button size="sm" variant="ghost" onClick={onClose} aria-label="Close"><IconX className="h-4 w-4" /></Button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {error ? <p className="text-[13px] text-rose-300">{error}</p> : !session ? <Skeleton className="h-64" /> : (
            <>
              <SessionInfo ws={ws} session={session} setSession={setSession} reload={reload} onChanged={onChanged} />
              <TranscriptToggle messages={session.messages} tenantId={session.tenantId} />
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
