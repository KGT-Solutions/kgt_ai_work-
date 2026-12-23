import { useCallback, useState } from 'react';
import { clientLayout, useSession } from '../../components/shell/DashboardShell';
import CrmIntegrations from '../../components/workspace/CrmIntegrations';
import HubspotIntegration from '../../components/workspace/HubspotIntegration';
import HelpdeskIntegration from '../../components/workspace/HelpdeskIntegration';
import WebhooksPanel from '../../components/workspace/WebhooksPanel';
import GoogleSheetsSync from '../../components/workspace/GoogleSheetsSync';
import { IntegrationActivityCard } from '../../components/workspace/integrationKit';
import { PageHeader } from '../../components/ui';

// Every integration here uses the company's OWN key (bring your own key): KGT
// holds no Zoho, HubSpot or Google app, and KGT staff can't see these pages'
// data (the API answers 403 company_only on its staff routes).
export default function IntegrationsPage() {
  const { ws, bots } = useSession();
  const support = bots.includes('support');
  const sales = bots.includes('sales');
  // Bumped after any connect / change / disconnect so the activity card reloads,
  // and so the two CRM cards re-read which one holds the single CRM slot.
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  return (
    <>
      <PageHeader title="Integrations"
        description={`Connect KGT AI Hub to the tools your team already uses, with keys from your own accounts. ${sales ? 'Captured leads flow out, status changes flow back' : 'Visitors who raise tickets are added to your CRM'}${support ? ', escalations open helpdesk tickets' : ''}, and events reach your own systems via webhooks or Google Sheets.`} />
      <div className="space-y-5">
        <CrmIntegrations ws={ws} onChange={changed} refreshKey={version} />
        <HubspotIntegration ws={ws} onChange={changed} refreshKey={version} />
        {/* The helpdesk mirrors Support tickets: shown only with the Support bot. */}
        {support && <HelpdeskIntegration ws={ws} onChange={changed} />}
        <GoogleSheetsSync ws={ws} bots={bots} onChange={changed} />
        <WebhooksPanel ws={ws} bots={bots} />
        <IntegrationActivityCard ws={ws} refreshKey={version} />
      </div>
    </>
  );
}
IntegrationsPage.getLayout = clientLayout;
