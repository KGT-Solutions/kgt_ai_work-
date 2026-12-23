import { Card, Pill, Button, IconCalendar, IconFile, IconPhone, IconLink } from '..';

// "Templates for fertility clinics" — a grid of starter actions.
// props: templates [{ id, icon, title, status:'added'|'draft'|'add' }], onAdd
const ICONS = { calendar: IconCalendar, file: IconFile, phone: IconPhone, link: IconLink };

function Status({ status, onAdd }) {
  // "Active" is a STATUS, not an action — a Vivid Blue pill with a dot (matches
  // the "blue = live" convention used on the Integrations tiles). Only "Add" is a button.
  if (status === 'added') return (
    <Pill tone="blue" className="gap-1.5"><span className="size-1.5 rounded-full bg-orb-white" aria-hidden="true" />Active</Pill>
  );
  if (status === 'draft') return <Pill tone="neutral">Draft</Pill>;
  return <Button size="sm" onClick={onAdd}>Add</Button>;
}

export default function TemplatesCard({ templates = [], onAdd }) {
  return (
    <Card title="Templates for the user action" subtitle="Pick one and change what you need. Setup is a choice, not a build.">
      {/* Mobile (3A): list rows — title + status */}
      <ul className="-mt-1 divide-y divide-orb-hairline lg:hidden">
        {templates.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-3 py-3">
            <p className="min-w-0 flex-1 truncate orb-body-strong text-orb-ink">{t.title}</p>
            <Status status={t.status} onAdd={() => onAdd?.(t)} />
          </li>
        ))}
      </ul>

      {/* Desktop: tile grid */}
      <div className="hidden grid-cols-2 gap-3 sm:grid-cols-3 lg:grid">
        {templates.map((t) => {
          const Icon = ICONS[t.icon] || IconCalendar;
          return (
            <div key={t.id} className="flex flex-col justify-between rounded-xl border border-orb-hairline p-3">
              <div className="flex items-start justify-between gap-2">
                <span className="text-orb-ink"><Icon size={18} /></span>
                <Status status={t.status} onAdd={() => onAdd?.(t)} />
              </div>
              <p className="mt-6 orb-body-strong text-orb-ink">{t.title}</p>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
