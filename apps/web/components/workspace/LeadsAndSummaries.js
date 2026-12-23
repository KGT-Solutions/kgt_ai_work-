import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/router';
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

// Read-only: alerts go to the mailbox set up in the Email section (else the
// signup email). To change it, the company changes its Email section.
function AlertRecipients({ ws }) {
  const [settings, setSettings] = useState(null);

  useEffect(() => { ws.getNotifications().then(setSettings).catch(() => {}); }, [ws]);
  if (!settings) return null;

  const fromEmailSection = settings.source === 'email-section';
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-[13px] sm:flex-row sm:items-center sm:justify-between">
      <p className="flex min-w-0 items-start gap-2 text-fg-3">
        <IconMail className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />
        <span className="min-w-0">
          New leads, tickets and handoffs are emailed to{' '}
          <span className="text-fg-2">{settings.recipients.length ? settings.recipients.join(', ') : 'no one yet'}</span>
          {fromEmailSection ? <span> (your Email section mailbox)</span>
            : settings.recipients.length > 0 && <span> (your account email — set up your mailbox in the Email section to use it instead)</span>}.
        </span>
      </p>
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
