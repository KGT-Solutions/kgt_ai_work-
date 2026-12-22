import Head from 'next/head';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { InstructionsStudio } from '../../components/orb/instructions';

// Instructions — Orb translation of the dashboard /dashboard/instructions page.
// Same editor, same ws.* API surface, Orb design system. A single in-place
// editor (not a directory), so no drawer. The dashboard page is left untouched.

export default function InstructionsPage() {
  return (
    <>
      <Head><title>Instructions · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 lg:gap-7">
        <div>
          <h1 className="orb-page-title text-orb-ink">Instructions</h1>
          <p className="mt-1 orb-body text-orb-secondary">Shape how each assistant sounds — tone, style and length. Your knowledge, prices and safety rules stay locked and always apply.</p>
        </div>

        <InstructionsStudio />
      </div>
    </>
  );
}

InstructionsPage.getLayout = orbLayout;
