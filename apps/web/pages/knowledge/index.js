import { useMemo, useState } from 'react';
import Head from 'next/head';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import {
  KnowledgeReadinessCard, AddKnowledgeCard, KnowledgeTable, KnowledgeRowMenu,
  ScanWebsiteDrawer, UploadFilesDrawer, WriteEntryDrawer,
  CatalogSection, WebsiteSyncSection, ImprovementsSection
} from '../../components/orb/knowledge';
import { Toast, Segmented } from '../../components/orb';
import { useDocuments, QK } from '../../components/orb/queries';
import { clientWorkspace } from '../../lib/api';
import { categoryLabel } from '../../lib/documentCategories';
import { botScopeLabel, DEFAULT_BOT_SCOPE } from '../../lib/botScopes';

// Knowledge page. The table ("Knowledge Orb can use") is wired to the real
// workspace API (ws.listDocuments); the readiness and add cards are still mock.

// Category → Orb pill tone.
const CAT_TONE = { CORE_OVERVIEW: 'neutral', FAQ: 'blue', CUSTOM_POLICY: 'yellow' };
const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); } catch { return ''; } };
const fmtDateTime = (iso) => { try { return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
// Readiness score → status pill. Bands mirror the API's levels (≥80 ready,
// 50–79 moderate, <50 not ready); yellow = needs your attention.
const readinessLevel = (score) =>
  score >= 80 ? { label: 'Ready', tone: 'tint' }
    : score >= 50 ? { label: 'Moderate', tone: 'yellow' }
      : { label: 'Not ready', tone: 'yellow' };
// Where a document came from (TenantDocument.origin) — the real source, same as
// the dashboard's source filter. Falls back to 'website' for a legacy doc that
// only has a sourceUrl; null = added before source tracking ("Not labelled").
const originOf = (d) => d.origin || (d.sourceUrl ? 'website' : null);
const originSub = (d) => {
  switch (originOf(d)) {
    case 'website': return d.sourceUrl || 'Website page';
    case 'file': return d.sourceFile || 'Uploaded file';
    case 'written': return 'Written entry';
    case 'catalog': return 'Product catalog';
    default: return 'Not labelled';
  }
};

// Map one API document → a table row.
const toRow = (d) => ({
  id: d.id,
  title: d.title || '',
  sub: originSub(d),
  origin: originOf(d),
  categoryId: d.category, // raw enum, for the edit form
  category: { label: categoryLabel(d.category), tone: CAT_TONE[d.category] || 'neutral' },
  // "Used by" = bot scope; the label shows only when it's not the default AUTO,
  // but the raw value is carried so the Edit drawer can prefill it.
  botScope: d.botScope || DEFAULT_BOT_SCOPE,
  usedBy: d.botScope && d.botScope !== 'AUTO' ? `${botScopeLabel(d.botScope)} bot${d.botScope === 'BOTH' ? 's' : ''}` : null,
  chars: (d.content?.length || 0).toLocaleString(),
  added: fmtDate(d.createdAt),
  content: d.content || ''
});

const DATA = {
  addNote: 'FAQ is read first for patient questions. Policies & pricing is trusted for money and refunds.'
};

const SECTIONS = [
  { value: 'documents', label: 'Documents' },
  { value: 'catalog', label: 'Product catalog' },
  { value: 'sync', label: 'Website sync' },
  { value: 'improvements', label: 'Improvements' }
];

export default function KnowledgePage() {
  const [section, setSection] = useState('documents'); // top-level tab
  const [drawer, setDrawer] = useState(null); // 'scan' | 'upload' | 'write' | null
  const [menuEntry, setMenuEntry] = useState(null); // row ⋯ menu (mobile)
  const [editEntry, setEditEntry] = useState(null); // entry being edited in the Write drawer
  const [toast, setToast] = useState(null); // { message, actionLabel?, onAction? }
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [readinessBot, setReadinessBot] = useState('support'); // readiness card bot switcher
  const close = () => { setDrawer(null); setEditEntry(null); };

  // Improvements → "Add to knowledge": jump to the Documents tab and open the
  // Write drawer (seeded with the missed question) or the Upload drawer.
  const addTextFromImprovement = (question) => { setSection('documents'); setEditEntry(question ? { title: question } : null); setDrawer('write'); };
  const addUploadFromImprovement = () => { setSection('documents'); setDrawer('upload'); };

  // Real documents for the table.
  const qc = useQueryClient();
  const ws = useMemo(() => clientWorkspace(), []);
  const { data: docs = [], isLoading, error } = useDocuments();

  // Readiness report (per-bot training). getReadiness is a cheap read of the
  // saved report (no AI call); poll while a background audit is running.
  const { data: readiness, isLoading: readinessLoading, error: readinessError } = useQuery({
    queryKey: ['orb-readiness'],
    queryFn: () => ws.getReadiness(),
    refetchInterval: (query) => (query.state.data?.running ? 5000 : false)
  });
  // Run a (new) training check — an AI call, billed to the tenant, run only on
  // demand. Refreshes the saved report on success.
  const runAudit = useMutation({
    mutationFn: () => ws.runReadinessAudit(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orb-readiness'] }),
    onError: (e) => setToast({ message: e.message || 'Could not run the training check.' })
  });
  const auditRunning = runAudit.isPending || runAudit.isLoading || !!readiness?.running;

  const report = readiness?.report || null;
  const botReport = report?.bots?.[readinessBot] || null;
  const gapList = (botReport?.criticalGaps || []).map((g) => ({ title: g, actionLabel: 'Add' }));
  const gapCount = gapList.length;
  const readinessStatus = botReport ? readinessLevel(botReport.score) : null;
  const readinessNote =
    readinessLoading ? 'Checking readiness…'
      : readinessError ? (readinessError.message || 'Could not load readiness')
        : !botReport ? 'Run a training check to see readiness.'
          : gapCount === 0 ? 'Nothing critical is missing.'
            : `${gapCount} gap${gapCount === 1 ? '' : 's'} keep it below 100`;
  const readinessCheckedAt =
    readiness?.running ? 'Checking now…'
      : report?.auditedAt ? `Checked ${fmtDateTime(report.auditedAt)}`
        : 'Not checked yet';

  const rows = docs.map(toRow);
  // Source filter by the real `origin` (like the dashboard): Website / Files /
  // Written / Product catalog, plus "Not labelled" for pre-tracking docs. The
  // catalog + unlabelled tabs appear only while such docs exist.
  const countOrigin = (o) => rows.filter((r) => r.origin === o).length;
  const catalogCount = countOrigin('catalog');
  const unlabelledCount = rows.filter((r) => r.origin == null).length;
  const tabs = [
    { key: 'all', label: 'All', count: rows.length },
    { key: 'website', label: 'Website pages', count: countOrigin('website') },
    { key: 'file', label: 'Files', count: countOrigin('file') },
    { key: 'written', label: 'Written', count: countOrigin('written') },
    ...(catalogCount ? [{ key: 'catalog', label: 'Product catalog', count: catalogCount }] : []),
    ...(unlabelledCount ? [{ key: 'unknown', label: 'Not labelled', count: unlabelledCount }] : [])
  ];
  const q = search.trim().toLowerCase();
  const visible = rows
    .filter((r) => (tab === 'all' ? true : tab === 'unknown' ? r.origin == null : r.origin === tab))
    .filter((r) => !q || (r.title || '').toLowerCase().includes(q) || (r.content || '').toLowerCase().includes(q) || (r.sub || '').toLowerCase().includes(q));
  const totalChars = docs.reduce((s, d) => s + (d.content?.length || 0), 0);
  const tableSubtitle = `${rows.length} entries · ${totalChars.toLocaleString()} characters`;

  // Both bots' scores for the readiness segmented switcher (2D).
  const botScore = (b) => report?.bots?.[b]?.score;
  const botOptions = [
    { value: 'support', label: botScore('support') != null ? `Support ${botScore('support')}` : 'Support' },
    { value: 'sales', label: botScore('sales') != null ? `Sales ${botScore('sales')}` : 'Sales' }
  ];

  const deleteEntry = async (entry) => {
    try {
      await ws.deleteDocument(entry.id);
      qc.invalidateQueries({ queryKey: QK.documents });
      qc.invalidateQueries({ queryKey: ['orb-readiness'] });
      setToast({ message: `Deleted “${entry.title}”` });
    } catch (err) {
      setToast({ message: err.message || 'Could not delete that entry.' });
    }
  };

  return (
    <>
      <Head><title>Knowledge · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 lg:gap-7">
          <div>
            <h1 className="orb-page-title text-orb-ink">Knowledge</h1>
            <p className="mt-1 orb-body text-orb-secondary">What Orb answers from. Every change is used from the next chat.</p>
          </div>

          <Segmented options={SECTIONS} value={section} onChange={setSection} ariaLabel="Knowledge section" className="self-start" />

          {section === 'documents' && (
            <>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-[612fr_480fr] lg:gap-7">
                <KnowledgeReadinessCard
                  score={botReport?.score ?? 0}
                  marker="Ready 80"
                  status={readinessStatus}
                  checkedAt={readinessCheckedAt}
                  gapsNote={readinessNote}
                  gaps={gapList}
                  bot={readinessBot}
                  onBot={setReadinessBot}
                  bots={botOptions}
                  onFix={() => setDrawer('write')}
                  onRunCheck={() => runAudit.mutate()}
                  running={auditRunning}
                  hasReport={!!report}
                  stale={!!readiness?.stale}
                />
                <AddKnowledgeCard note={DATA.addNote} onPick={setDrawer} />
              </div>

              <KnowledgeTable
                subtitle={tableSubtitle}
                tabs={tabs}
                activeTab={tab}
                onTab={setTab}
                search={search}
                onSearch={setSearch}
                entries={visible}
                loading={isLoading}
                error={error?.message}
                footerNote={`Showing ${visible.length} of ${rows.length}`}
                onMenu={setMenuEntry}
              />
            </>
          )}

          {section === 'catalog' && <CatalogSection />}
          {section === 'sync' && <WebsiteSyncSection />}
          {section === 'improvements' && (
            <ImprovementsSection onAddText={addTextFromImprovement} onAddUpload={addUploadFromImprovement} />
          )}
      </div>

      {/* Add-knowledge drawers (full-screen pages on mobile) */}
      <ScanWebsiteDrawer open={drawer === 'scan'} onClose={close} onUploadInstead={() => setDrawer('upload')} onAdded={(n) => setToast({ message: `${n} page${n === 1 ? '' : 's'} added to Knowledge`, actionLabel: 'Undo', onAction: () => { /* TODO: undo last add */ } })} />
      <UploadFilesDrawer open={drawer === 'upload'} onClose={close} />
      <WriteEntryDrawer open={drawer === 'write'} onClose={close} entry={editEntry} />

      {/* 2B.4 — toast (generic: message + optional action) */}
      <Toast open={!!toast} message={toast?.message} actionLabel={toast?.actionLabel} onAction={toast?.onAction} onClose={() => setToast(null)} />

      {/* Row ⋯ menu → Edit (prefills Write) / confirm delete (wired to the API) */}
      <KnowledgeRowMenu
        entry={menuEntry}
        onClose={() => setMenuEntry(null)}
        onEdit={(entry) => { setMenuEntry(null); setEditEntry(entry); setDrawer('write'); }}
        onDelete={deleteEntry}
      />
    </>
  );
}

KnowledgePage.getLayout = orbLayout;
