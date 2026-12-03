import { IconCheck, cx } from '..';

// The onboarding step tracker (§9 Step tracker).
// props: steps [label], current (index), heading/subheading (shown only in the
// compact mobile variant — the big page intro lives in the host on desktop).
//
// Two renderings from the same props:
//   • mobile (<lg): compact — "Step X of N" + current label + an N-segment bar
//     (done = ink, current = stroke/grey, upcoming = base), per the phone frames.
//   • desktop (lg+): the original full tracker with a labelled column per step.
export default function OrbStepTracker({ steps = [], current = 0, heading, subheading }) {
  return (
    <>
      {/* Mobile compact */}
      <div className="flex w-full flex-col gap-2 lg:hidden">
        {heading && (
          <div className="flex flex-col gap-0.5 pb-1">
            <p className="orb-small-strong text-orb-ink">{heading}</p>
            {subheading && <p className="orb-small text-orb-secondary">{subheading}</p>}
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className="orb-small-strong text-orb-ink">Step {current + 1} of {steps.length}</span>
          <span className="orb-small text-orb-secondary">{steps[current]}</span>
        </div>
        <div className="flex gap-1">
          {steps.map((label, i) => (
            <span
              key={label}
              className={cx('h-1 flex-1 rounded-full', i < current ? 'bg-orb-ink' : i === current ? 'bg-orb-stroke' : 'bg-orb-base')}
            />
          ))}
        </div>
      </div>

      {/* Desktop full */}
      <div className="mx-auto hidden w-full max-w-[880px] gap-3 lg:flex">
        {steps.map((label, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'next';
          return (
            <div key={label} className="flex min-w-0 flex-1 flex-col gap-2.5">
              <div className={cx('h-1 rounded-full', i <= current ? 'bg-orb-ink' : 'bg-orb-hairline')} />
              <div className="flex items-center gap-2">
                <span className={cx(
                  'flex size-5 shrink-0 items-center justify-center rounded-full orb-micro',
                  state === 'current' ? 'bg-orb-yellow text-orb-ink'
                    : state === 'done' ? 'bg-orb-ink text-orb-white'
                      : 'border border-orb-stroke bg-orb-white text-orb-ink'
                )}>
                  {state === 'done' ? <IconCheck size={12} /> : i + 1}
                </span>
                <span className={cx('truncate', state === 'current' ? 'orb-small-strong text-orb-ink' : 'orb-small text-orb-tertiary')}>{label}</span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
