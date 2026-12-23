import { useState } from 'react';
import Head from 'next/head';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { Select } from '../../components/orb';
import { RealConversations } from '../../components/orb/conversations';

// Conversations — real only. Wired to the Sessions API via RealConversations
// (list, transcript, per-bot counts, Summarize, Pause/Resume, Export). The one
// API-backed filter is the bot (Support / Sales / all).

const BOT_OPTIONS = [{ value: 'all', label: 'All bots' }, { value: 'support', label: 'Support' }, { value: 'sales', label: 'Sales' }];

export default function ConversationsPage() {
  const [botFilter, setBotFilter] = useState('all');

  return (
    <>
      <Head><title>Conversations · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="orb-page-title text-orb-ink">Conversations</h1>
            <p className="mt-1 orb-body text-orb-secondary">Every chat visitors had with Orb. Read the transcript and see where each answer came from.</p>
          </div>
          <Select ariaLabel="Bot" value={botFilter} options={BOT_OPTIONS} onChange={(e) => setBotFilter(e.target.value)} />
        </div>

        <RealConversations botType={botFilter} />
      </div>
    </>
  );
}

ConversationsPage.getLayout = orbLayout;
