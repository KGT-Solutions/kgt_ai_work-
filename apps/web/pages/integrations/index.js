import Head from 'next/head';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { IntegrationsDirectory } from '../../components/orb/integrations';

// Integrations — Orb translation of the dashboard /dashboard/integrations page.
// Same five providers, same ws.* API surface, Orb design system. Rendered as a
// scannable directory of status tiles (grouped by purpose); each opens its full
// form + activity log in a drawer, so the page stays one screen tall. The
// dashboard page is left untouched.

export default function IntegrationsPage() {
  return (
    <>
      <Head><title>Integrations · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 lg:gap-7">
        <div>
          <h1 className="orb-page-title text-orb-ink">Integrations</h1>
          <p className="mt-1 orb-body text-orb-secondary">Connect Orb to the tools your team already uses.</p>
        </div>

        <IntegrationsDirectory />
      </div>
    </>
  );
}

IntegrationsPage.getLayout = orbLayout;
