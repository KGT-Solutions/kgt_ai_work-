import { Card, Pill, IconCheck, IconRefresh } from '..';
import { cx } from '../util';

// "Install status" — a status pill + the 3 steps (copy / paste / first chat).
// A step with done === false shows a hollow marker instead of a check, so the
// card reads honestly before the widget is live.
// props: statusLabel, statusTone, note, steps [{ title, sub, done }]
export default function InstallStatusCard({ statusLabel = 'Live', statusTone = 'tint', note, steps = [] }) {
  return (
    <Card
      title={<span className="inline-flex items-center gap-2">Install status <Pill tone={statusTone}>{statusLabel}</Pill></span>}
      subtitle={note}
      headerRight={
        <span className="hidden items-center gap-1.5 orb-small text-orb-secondary lg:flex">
          <IconRefresh size={14} /> Updates while this page is open
        </span>
      }
    >
      <p className="mb-4 flex items-center gap-1.5 orb-small text-orb-secondary lg:hidden"><IconRefresh size={14} /> Updates while this page is open</p>
      <div className="grid grid-cols-1 border-t border-orb-hairline pt-5 sm:grid-cols-3 sm:divide-x sm:divide-orb-hairline">
        {steps.map((s, i) => (
          <div key={s.title} className={cx('flex items-center gap-3 py-2 sm:py-0', i > 0 && 'sm:pl-6', i < steps.length - 1 && 'sm:pr-6')}>
            <span className={cx('flex size-6 shrink-0 items-center justify-center rounded-full',
              s.done === false ? 'border border-orb-light-grey text-orb-tertiary' : 'bg-orb-ink text-orb-white')}>
              {s.done === false ? <span className="size-1.5 rounded-full bg-orb-light-grey" /> : <IconCheck size={14} />}
            </span>
            <div className="min-w-0">
              <p className="orb-body-strong text-orb-ink">{s.title}</p>
              <p className="orb-small text-orb-secondary">{s.sub}</p>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
