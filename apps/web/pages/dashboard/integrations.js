import { clientLayout, useSession } from '../../components/shell/DashboardShell';
import CrmIntegrations from '../../components/workspace/CrmIntegrations';
import HubspotIntegration from '../../components/workspace/HubspotIntegration';
import HelpdeskIntegration from '../../components/workspace/HelpdeskIntegration';
import WebhooksPanel from '../../components/workspace/WebhooksPanel';
import GoogleSheetsSync from '../../components/workspace/GoogleSheetsSync';
import { PageHeader } from '../../components/ui';

export default function IntegrationsPage() {
  const { ws, bots } = useSession();
  const support = bots.includes('support');
  const sales = bots.includes('sales');
  return (
    <>
      <PageHeader title="Integrations"
        description={`Connect KGT AI Hub to the tools your team already uses. ${sales ? 'Captured leads flow out, status changes flow back' : 'Visitors who raise tickets are added to your CRM'}${support ? ', escalations open helpdesk tickets' : ''}, and events reach your own systems via webhooks or Google Sheets.`} />
      <div className="space-y-5">
        <CrmIntegrations ws={ws} />
        <HubspotIntegration ws={ws} />
        {/* The helpdesk mirrors Support tickets: shown only with the Support bot. */}
        {support && <HelpdeskIntegration ws={ws} />}
        <GoogleSheetsSync ws={ws} bots={bots} />
        <WebhooksPanel ws={ws} bots={bots} />
      </div>
    </>
  );
}
IntegrationsPage.getLayout = clientLayout;
