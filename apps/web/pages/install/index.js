import Head from 'next/head';
import { useQuery } from '@tanstack/react-query';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { useSession } from '../../components/shell/DashboardShell';
import { embedSnippet } from '../../lib/api';
import { InstallStatusCard, SnippetsCard, WherePasteCard, KeysCard, useKeyIssuer } from '../../components/orb/install';

// Install page. Snippets are built by the shared embedSnippet(slug, apiKey, bot)
// helper (same as the dashboard EmbedSnippets) with the tenant's real slug; the
// api-key stays the YOUR_API_KEY placeholder because keys are shown once, so the
// tenant pastes their own. The status card is wired to ws.getInstallStatus.

const fmtDateTime = (iso) => { try { return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
const shortUrl = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

// Static help copy (instructions, not data).
const WHERE_PASTE = [
  { title: 'On every page', body: 'Paste it just before </body>. Site builders call this custom code or footer scripts.' },
  { title: 'Check it worked', body: 'Open any page with the snippet. The status above changes to “Widget seen” within a minute.' },
  { title: 'Live comes from a real chat', body: 'Orb shows Live only after the first visitor chat on your site.' }
];

export default function InstallPage() {
  const { tenant, ws } = useSession();
  // One shared "issue a key" flow; every "make a key" button opens the same popup.
  const { open, modals } = useKeyIssuer();

  // Has the widget loaded on the customer's site yet? Poll while the page is open.
  const { data: install } = useQuery({
    queryKey: ['orb-install-status'],
    queryFn: () => ws.getInstallStatus(),
    refetchInterval: 30000
  });

  const slug = tenant?.slug || '';
  const installed = !!install?.installed;

  const snippets = [
    { id: 'public', icon: 'globe', title: 'Public pages', sub: 'Anyone visiting your site', code: embedSnippet(slug, null, 'sales'), onMakeKey: open },
    { id: 'login', icon: 'lock', title: 'Behind a login', sub: 'Pages only signed-in users see', code: embedSnippet(slug, null, 'support'), onMakeKey: open }
  ];

  const status = {
    statusLabel: !install ? '…' : installed ? 'Live' : 'Not live yet',
    statusTone: installed ? 'tint' : 'neutral',
    note: !install ? 'Checking install status…'
      : installed
        ? `Widget seen ${fmtDateTime(install.seenAt)}${install.url ? ` on ${shortUrl(install.url)}` : ''}.`
        : 'No widget traffic yet — paste a snippet on your site to go live.',
    steps: [
      { title: 'Copy a snippet', done: true, sub: install?.keyPrefix ? `Using key ${install.keyPrefix}…` : 'Make a key below, then copy' },
      { title: 'Paste it on your site', done: installed, sub: installed ? 'Widget detected' : 'Waiting for the first visitor' },
      { title: 'First visitor chat', done: installed, sub: installed ? `Seen ${fmtDateTime(install.seenAt)}` : 'Not yet' }
    ]
  };

  return (
    <>
      <Head><title>Install · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 lg:gap-7">
          <div>
            <h1 className="orb-page-title text-orb-ink">Install</h1>
            <p className="mt-1 orb-body text-orb-secondary">Put Orb on your website: one line of code, pasted once on every page.</p>
          </div>

          <InstallStatusCard {...status} />

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[630fr_480fr] lg:gap-7">
            <SnippetsCard snippets={snippets} footerNote="The full key is shown once, right after you make it. Replace YOUR_API_KEY in each snippet with your key — make a new one only to add Orb somewhere new or replace a lost key." />
            <WherePasteCard sections={WHERE_PASTE} />
          </div>

          <KeysCard onMakeKey={open} />
      </div>
      {modals}
    </>
  );
}

InstallPage.getLayout = orbLayout;
