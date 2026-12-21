import { useCallback } from 'react';
import { useRouter } from 'next/router';
import { clientLayout, useSession } from '../../components/shell/DashboardShell';
import DocumentManager from '../../components/workspace/DocumentManager';
import CatalogPanel from '../../components/workspace/CatalogPanel';
import SitemapSync from '../../components/workspace/SitemapSync';
import ImprovementsPanel from '../../components/workspace/ImprovementsPanel';
import { PageHeader, Segmented } from '../../components/ui';

const TABS = [
  { value: 'documents', label: 'Documents' },
  { value: 'catalog', label: 'Product catalog' },
  { value: 'sync', label: 'Website sync' },
  { value: 'improvements', label: 'Improvements' }
];
const TAB_IDS = TABS.map((t) => t.value);

// Knowledge: free-text knowledge (FAQs, policies, overviews, technical docs —
// organised by category inside the manager), the structured product catalog
// (CSV → queryable rows + a document the bots answer from), website sync, and
// Improvements (questions the bots missed, each with Edit → Text / Upload
// straight into the Documents tab).
//
// The open tab lives in the URL so links land in the right place:
//   ?tab=documents&mode=write&question=…   (Improvements → Edit → Text: seeded Write editor)
//   ?tab=documents&mode=upload             (Improvements → Edit → Upload: upload zone)
//   ?tab=documents&doc=<id>                (a transcript's "Answered from" link)
//   ?tab=improvements&session=<id>         (Improvements tab with a conversation drawer open)
export default function DocumentsPage() {
  const { ws, bots } = useSession();
  const router = useRouter();
  const q = router.query;
  const tab = TAB_IDS.includes(q.tab) ? q.tab : 'documents';

  const setQuery = useCallback((changes, { replaceAll = false } = {}) => {
    const query = replaceAll ? { ...changes } : { ...router.query, ...changes };
    for (const k of Object.keys(query)) if (query[k] == null) delete query[k];
    router.push({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
  }, [router]);

  // Switching tabs drops the one-off deep-link bits (mode, question, doc, session).
  const setTab = (v) => setQuery(v === 'documents' ? {} : { tab: v }, { replaceAll: true });

  const docMode = typeof q.mode === 'string' ? q.mode : null;
  const prefillQuestion = typeof q.question === 'string' ? q.question : '';
  const focusDocId = typeof q.doc === 'string' ? q.doc : null;
  const openSession = typeof q.session === 'string' ? q.session : null;
  const onOpenSession = useCallback((id) => setQuery({ session: id }), [setQuery]);

  // The URL (and so the tab) is only known after hydration; rendering before
  // that would mount — and fetch — the Documents tab for a ?tab=improvements link.
  if (!router.isReady) return <PageHeader title="Knowledge" description="Loading…" />;

  return (
    <>
      <PageHeader title="Knowledge" description="Everything your bots know — written knowledge, your product catalog, and the questions they couldn't answer yet." />
      <div className="mb-4">
        <Segmented label="Section" value={tab} onChange={setTab} options={TABS} />
      </div>
      {tab === 'documents' && <DocumentManager ws={ws} audience="client" initialMode={docMode} prefillQuestion={prefillQuestion} focusDocId={focusDocId} bots={bots} />}
      {tab === 'catalog' && <CatalogPanel ws={ws} />}
      {tab === 'sync' && <SitemapSync ws={ws} audience="client" />}
      {tab === 'improvements' && <ImprovementsPanel ws={ws} openId={openSession} onOpenChange={onOpenSession} bots={bots} />}
    </>
  );
}
DocumentsPage.getLayout = clientLayout;
