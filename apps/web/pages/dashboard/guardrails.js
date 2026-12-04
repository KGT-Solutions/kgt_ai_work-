import { clientLayout, useSession } from '../../components/shell/DashboardShell';
import GuardrailsSettings from '../../components/workspace/GuardrailsSettings';
import { PageHeader } from '../../components/ui';

export default function GuardrailsPage() {
  const { ws } = useSession();
  return (
    <>
      <PageHeader title="Guardrails"
        description="Protect your bots and your budget: the chat features your plan includes, per-visitor rate limits, spam detection, country blocking, and your voice allowance." />
      <GuardrailsSettings ws={ws} />
    </>
  );
}
GuardrailsPage.getLayout = clientLayout;
