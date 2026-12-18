import { Card, IconCheck, cx } from '..';
import { useDocuments, useApiKeys } from '../queries';

// Overview setup checklist — the three steps to answering customers, mirroring
// the dashboard (Overview.js). Derived entirely from the documents + API-key
// caches the hero already loads, so no extra fetch. Read-only: each step shows
// done/undone + a short detail; the deep actions live on their own pages.

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function SetupChecklistCard({ className = '' }) {
  const { data: docs } = useDocuments();
  const { data: keys } = useApiKeys();

  const liveKeys = (keys || []).filter((k) => !k.revokedAt);
  const widgetSeen = liveKeys.some((k) => k.lastUsedAt);

  const steps = [
    { done: (docs?.length || 0) > 0, label: 'Add knowledge', detail: plural(docs?.length || 0, 'document') },
    { done: liveKeys.length > 0, label: 'Issue an API key', detail: `${liveKeys.length} active` },
    { done: widgetSeen, label: 'Embed the widget on your site', detail: widgetSeen ? 'Widget traffic seen' : 'Waiting for the first visitor' }
  ];

  return (
    <Card title="Setup" className={className}>
      <ol className="flex flex-col gap-1">
        {steps.map((s, i) => (
          <li key={s.label} className="flex items-center gap-3 py-1.5">
            <span className={cx(
              'flex size-7 shrink-0 items-center justify-center rounded-full border orb-small-strong tabular-nums',
              s.done ? 'border-orb-ink bg-orb-ink text-orb-white' : 'border-orb-light-grey text-orb-tertiary'
            )}>
              {s.done ? <IconCheck size={14} /> : i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cx('block orb-body-strong', s.done ? 'text-orb-secondary' : 'text-orb-ink')}>{s.label}</span>
              <span className="block orb-small text-orb-tertiary">{s.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
