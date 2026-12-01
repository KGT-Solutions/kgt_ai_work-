import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { Button, Input } from '../ui';
import { useToast } from '../ui/toast';
import { IconMail } from '../ui/icons';
import LeadsPanel from './LeadsPanel';
import { SessionDrawer } from './SessionDetails';

// Leads & Summaries: visitors who left an email, each with the AI summary
// written when the lead came in, plus who on the team gets the alert emails.
// A lead's "Open session" opens its conversation in a drawer; the open session
// lives in the URL (?session=<id>) so the back button closes it. Used by the
// client dashboard and the staff console's tenant page.
//
// Every conversation (with its session ID and on-demand AI summary) lives in
// Conversations (pages/dashboard/conversations.js); Improvements lives in the
// Knowledge section (pages/dashboard/documents.js?tab=improvements).

function AlertRecipients({ ws }) {
  const toast = useToast();
  const [settings, setSettings] = useState(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { ws.getNotifications().then(setSettings).catch(() => {}); }, [ws]);
  if (!settings) return null;

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      setSettings(await ws.updateNotifications(draft));
      setEditing(false);
      toast.success('Alert recipients saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const pct = Math.round((settings.lowConfidenceBelow ?? 0.25) * 100);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-[13px] sm:flex-row sm:items-center sm:justify-between">
      <p className="flex min-w-0 items-start gap-2 text-fg-3">
        <IconMail className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />
        <span className="min-w-0">
          New leads, handoffs and answers under {pct}% confidence are emailed to{' '}
          <span className="text-fg-2">{settings.recipients.length ? settings.recipients.join(', ') : 'no one yet'}</span>
          {!settings.teamEmail && settings.recipients.length > 0 && <span> (your account email)</span>}.
        </span>
      </p>
      {editing ? (
        <form onSubmit={save} className="flex w-full gap-2 sm:w-auto">
          <Input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="team@company.com, sales@company.com"
            aria-label="Alert email addresses" className="h-8 min-w-0 flex-1 text-[13px] sm:w-72" />
          <Button size="sm" type="submit" loading={saving}>Save</Button>
          <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>Cancel</Button>
        </form>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => { setDraft(settings.teamEmail || ''); setEditing(true); }}>Change</Button>
      )}
    </div>
  );
}

export default function LeadsAndSummaries({ ws }) {
  const router = useRouter();
  const openSession = typeof router.query.session === 'string' ? router.query.session : null;
  const onDashboard = !!router.pathname?.startsWith('/dashboard');

  // Older links point at views that moved: ?view=improvements → Knowledge ›
  // Improvements, ?view=sessions → Conversations (same session open).
  const movedTo = !onDashboard ? null
    : router.query.view === 'improvements' ? { pathname: '/dashboard/documents', query: { tab: 'improvements', ...(openSession ? { session: openSession } : {}) } }
      : router.query.view === 'sessions' ? { pathname: '/dashboard/conversations', query: openSession ? { session: openSession } : {} }
        : null;
  const movedKey = movedTo ? JSON.stringify(movedTo) : null;
  useEffect(() => {
    if (movedKey) router.replace(JSON.parse(movedKey));
  }, [movedKey, router]);

  const setSession = useCallback((id) => {
    const query = { ...router.query, session: id };
    if (!id) delete query.session;
    router.push({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
  }, [router]);
  const close = useCallback(() => setSession(null), [setSession]);

  // Don't flash (or fetch) the Leads view while forwarding an old link.
  if (movedTo) return null;

  return (
    <div className="space-y-4">
      <AlertRecipients ws={ws} />
      <LeadsPanel ws={ws} onOpenSession={setSession} />
      {openSession && <SessionDrawer ws={ws} sessionId={openSession} onClose={close} />}
    </div>
  );
}
