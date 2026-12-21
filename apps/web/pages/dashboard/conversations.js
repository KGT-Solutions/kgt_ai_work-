import { useCallback } from 'react';
import { useRouter } from 'next/router';
import { clientLayout, useSession } from '../../components/shell/DashboardShell';
import ConversationsPanel from '../../components/workspace/ConversationsPanel';
import { PageHeader } from '../../components/ui';

// Every visitor's chat in its own space, split by the agent they talked to
// (Sales vs Support). Opening one shows its session on the right: the session
// ID, pause/resume, the lead, and an on-demand AI summary.
//
// Where you are lives in the URL so links land on the right chat:
//   ?agent=sales                  the Sales visitor list
//   ?session=<id>                 one chat (a handoff alert email's link)
export default function ConversationsPage() {
  const { ws, bots } = useSession();
  const router = useRouter();
  const agent = typeof router.query.agent === 'string' ? router.query.agent : null;
  const openId = typeof router.query.session === 'string' ? router.query.session : null;

  const onNavigate = useCallback(({ agent: nextAgent, session }) => {
    const query = {};
    if (nextAgent) query.agent = nextAgent;
    if (session) query.session = session;
    router.push({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: true });
  }, [router]);

  // The URL is only known after hydration; don't mount (and fetch) the wrong view first.
  if (!router.isReady) return <PageHeader title="Conversations" description="Loading…" />;

  return (
    <>
      <PageHeader title="Conversations"
        description="Every visitor's chat, grouped by the agent they talked to. Open one to see its session ID and ask the AI for a summary when you need it." />
      <ConversationsPanel ws={ws} agent={agent} openId={openId} onNavigate={onNavigate} bots={bots} />
    </>
  );
}
ConversationsPage.getLayout = clientLayout;
