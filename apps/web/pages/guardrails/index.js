import Head from 'next/head';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { GuardrailsStudio, RetentionCard } from '../../components/orb/guardrails';

// Guardrails — Orb translation of the dashboard /dashboard/guardrails page.
// Chat features (plan-gated), per-visitor rate limit, spam auto-pause, country
// blocking, voice allowance, and chat-log retention. Same ws.* APIs; the
// dashboard page is left untouched.

export default function GuardrailsPage() {
  return (
    <>
      <Head><title>Guardrails · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 lg:gap-7">
        <div>
          <h1 className="orb-page-title text-orb-ink">Guardrails</h1>
          <p className="mt-1 orb-body text-orb-secondary">Safety limits, chat features and how long conversations are kept.</p>
        </div>
        <GuardrailsStudio />
        <RetentionCard />
      </div>
    </>
  );
}

GuardrailsPage.getLayout = orbLayout;
