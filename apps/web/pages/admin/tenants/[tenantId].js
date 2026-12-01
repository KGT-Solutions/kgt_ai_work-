import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useMemo, useState } from 'react';
import { staffLayout } from '../../../components/shell/DashboardShell';
import BotSandbox from '../../../components/workspace/BotSandbox';
import DocumentManager from '../../../components/workspace/DocumentManager';
import KeyVault from '../../../components/workspace/KeyVault';
import Overview from '../../../components/workspace/Overview';
import LeadsAndSummaries from '../../../components/workspace/LeadsAndSummaries';
import ImprovementsPanel from '../../../components/workspace/ImprovementsPanel';
import ConversationsPanel from '../../../components/workspace/ConversationsPanel';
import TicketsList from '../../../components/workspace/TicketsList';
import UsagePanel, { usd } from '../../../components/workspace/UsagePanel';
import { Badge, Button, Card, PageHeader, Segmented, Skeleton, cx } from '../../../components/ui';
import { useToast } from '../../../components/ui/toast';
import { IconArrowLeft } from '../../../components/ui/icons';
import { api, staffWorkspace } from '../../../lib/api';

// KGT staff inside one company: profile, contact and status, then the same
// workspace components the company sees on its own dashboard.
const TABS = ['Overview', 'Documents', 'Test bots', 'API keys', 'Tickets', 'Leads', 'Conversations', 'Usage'];

// Plan-gated features KGT grants per subscription (Tenant entitlement columns).
const ENTITLEMENTS = [
  { field: 'entImageUpload', label: 'Photo upload', desc: 'Visitors can attach a photo in chat for the assistant to read.' },
  { field: 'entVoiceInput', label: 'Voice input', desc: 'Visitors can speak instead of typing; speech is transcribed into the chat.' },
  { field: 'entSpeechToSpeech', label: 'Voice conversation', desc: 'Visitors speak and hear the assistant speak back (speech-to-speech).' }
];

export default function StaffTenant() {
  const router = useRouter();
  const toast = useToast();
  const { tenantId } = router.query;
  const [tenant, setTenant] = useState(null);
  const [tab, setTab] = useState('Overview');
  const [busy, setBusy] = useState(false);
  const ws = useMemo(() => (tenantId ? staffWorkspace(tenantId) : null), [tenantId]);

  const load = () => api.getTenant(tenantId).then(setTenant).catch((e) => toast.error(e.message));
  useEffect(() => { if (tenantId) load(); }, [tenantId]);

  const toggle = async () => {
    setBusy(true);
    try {
      await api.updateTenant(tenant.id, { active: !tenant.active });
      toast.success(tenant.active ? 'Deactivated — dashboard, keys and widget stop immediately.' : 'Reactivated.');
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  // The subscription handle: switch a plan-gated feature on/off for this company.
  // On = the tenant may use it (and toggle it themselves on their Guardrails
  // page). Off = locked for them, whatever their own preference says.
  const setEntitlement = async (field, label, value) => {
    setBusy(true);
    try {
      await api.updateTenant(tenant.id, { [field]: value });
      toast.success(`${label} ${value ? 'enabled' : 'disabled'} for ${tenant.name}.`);
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!tenant || !ws) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><Skeleton className="h-32" /><Skeleton className="h-64" /></div>;
  const m = tenant.metrics;

  return (
    <>
      <Link href="/admin" className="mb-4 inline-flex items-center gap-1.5 text-sm text-fg-3 hover:text-fg-2"><IconArrowLeft className="h-4 w-4" />All companies</Link>
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-3">{tenant.name}<Badge tone={tenant.active ? 'success' : 'neutral'} dot>{tenant.active ? 'Active' : 'Deactivated'}</Badge></span>}
        description={`${tenant.industryLabel} · ${tenant.slug}`}
        actions={<Button variant={tenant.active ? 'danger' : 'primary'} onClick={toggle} loading={busy}>{tenant.active ? 'Deactivate company' : 'Reactivate company'}</Button>} />

      <Card className="mb-6 p-5">
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="Contact">{m.accounts.length ? m.accounts.map((a) => `${a.name ? `${a.name} · ` : ''}${a.email}`).join(', ') : tenant.signupEmail || 'Staff-created (no login)'}</Fact>
          <Fact label="Joined">{new Date(tenant.createdAt).toLocaleString()}</Fact>
          <Fact label="Support confidence gate">{Math.round(tenant.minConfidence * 100)}%</Fact>
          <Fact label="Knowledge">{m.documents} documents</Fact>
          <Fact label="API keys">{m.activeKeys} active{m.keyLastUsedAt ? `, last used ${new Date(m.keyLastUsedAt).toLocaleString()}` : ', not used yet'}</Fact>
          <Fact label="Usage">{m.conversations} conversations · {m.questions} questions · {m.llmCalls} AI answers (≈ {usd(m.estimatedCostUsd)}) · {m.cacheHits} from cache</Fact>
          <Fact label="Support · Sales">
            {m.byBot.support.conversations} conversations, {m.byBot.support.aiAnswers} answers, {usd(m.byBot.support.costUsd)} · {m.byBot.sales.conversations} conversations, {m.byBot.sales.aiAnswers} answers, {usd(m.byBot.sales.costUsd)}
            {m.byBot.other?.conversations > 0 && <span className="text-fg-3"> · {m.byBot.other.conversations} older, not tagged to a bot</span>}
          </Fact>
        </dl>
      </Card>

      <Card className="mb-6 p-5">
        <h3 className="text-sm font-semibold text-fg">Subscription features</h3>
        <p className="mt-1 text-[13px] text-fg-3">
          Switch on what this company has paid for. Each one the tenant can then turn on/off on their own Guardrails page;
          anything left off here stays locked for them there.
        </p>
        <div className="mt-4 divide-y divide-white/[0.06]">
          {ENTITLEMENTS.map((ent) => (
            <div key={ent.field} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-fg-2">{ent.label}</div>
                <p className="mt-0.5 text-[13px] text-fg-3">{ent.desc}</p>
              </div>
              <EntToggle
                checked={!!tenant[ent.field]}
                disabled={busy}
                onChange={() => setEntitlement(ent.field, ent.label, !tenant[ent.field])}
                label={`${ent.label} ${tenant[ent.field] ? 'enabled' : 'disabled'}`}
              />
            </div>
          ))}
        </div>
      </Card>

      <div role="tablist" aria-label="Workspace" className="mb-6 flex gap-1 overflow-x-auto border-b border-white/[0.06]">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={cx('relative whitespace-nowrap px-3 py-2.5 text-sm font-medium transition', tab === t ? 'text-fg' : 'text-fg-3 hover:text-fg-2')}>
            {t}
            {tab === t && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-400" />}
          </button>
        ))}
      </div>

      <div key={tab} className="animate-fade-up">
        {tab === 'Overview' && <Overview ws={ws} tenant={tenant} />}
        {tab === 'Documents' && <StaffKnowledge ws={ws} />}
        {tab === 'Test bots' && <BotSandbox ws={ws} tenant={tenant} />}
        {tab === 'API keys' && <KeyVault ws={ws} tenant={tenant} />}
        {tab === 'Tickets' && <TicketsList ws={ws} />}
        {tab === 'Leads' && <LeadsAndSummaries ws={ws} />}
        {tab === 'Conversations' && <StaffConversations ws={ws} />}
        {tab === 'Usage' && <UsagePanel ws={ws} />}
      </div>
    </>
  );
}
StaffTenant.getLayout = staffLayout;

// Documents tab: the company's documents plus Improvements (questions the bots
// missed), matching the Knowledge section on the company's own dashboard.
const KNOWLEDGE_VIEWS = [{ value: 'documents', label: 'Documents' }, { value: 'improvements', label: 'Improvements' }];
function StaffKnowledge({ ws }) {
  const [view, setView] = useState('documents');
  const [openSession, setOpenSession] = useState(null);
  return (
    <div className="space-y-4">
      <Segmented label="Section" options={KNOWLEDGE_VIEWS} value={view} onChange={(v) => { setView(v); setOpenSession(null); }} />
      {view === 'documents' && <DocumentManager ws={ws} audience="staff" />}
      {view === 'improvements' && <ImprovementsPanel ws={ws} openId={openSession} onOpenChange={setOpenSession} />}
    </div>
  );
}

// Conversations tab: the same per-visitor chats as the company's Conversations
// page, with where-you-are held here instead of in the URL.
function StaffConversations({ ws }) {
  const [place, setPlace] = useState({ agent: null, session: null });
  return <ConversationsPanel ws={ws} agent={place.agent} openId={place.session} onNavigate={setPlace} />;
}

function Fact({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-fg-3">{label}</dt>
      <dd className="mt-0.5 text-fg-2">{children}</dd>
    </div>
  );
}

function EntToggle({ checked, disabled, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={cx(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
        checked ? 'bg-emerald-500' : 'bg-white/20',
        disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'
      )}
    >
      <span className={cx('inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform', checked ? 'translate-x-5' : 'translate-x-1')} />
    </button>
  );
}
