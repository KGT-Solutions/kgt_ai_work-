import Pill from './Pill';
import { cx } from './util';

// Inline notice for the "can't continue / heads up" states (Orb DS banner types:
// Info · Needs you). A grey subtle box with a marker, a title, an optional pill,
// and a description. NEVER red — "needs you" is always the yellow marker (DS §1).
//
// props:
//   tone   'needs-you' (yellow dot) | 'info' (info glyph)   — default 'needs-you'
//   title  string | node
//   body   string | node
//   pill   { label, tone? }   — tone defaults from the box tone
//   action node               — e.g. a small button/link under the body
//   role   aria role          — 'status' (default) or 'alert'
function Marker({ tone }) {
  if (tone === 'info') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#5C5C5C" strokeWidth="1.3" className="mt-0.5 shrink-0" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" />
        <path d="M8 7.3v3.4" strokeLinecap="round" />
        <circle cx="8" cy="5" r="0.7" fill="#5C5C5C" stroke="none" />
      </svg>
    );
  }
  return <span className="mt-[5px] block size-2.5 shrink-0 rounded-full bg-orb-yellow" aria-hidden="true" />;
}

export default function NoticeBox({ tone = 'needs-you', title, body, pill, action, role = 'status', className = '' }) {
  return (
    <div role={role} className={cx('rounded-[10px] bg-orb-subtle px-3.5 py-3', className)}>
      <div className="flex items-start gap-2">
        <Marker tone={tone} />
        <div className="min-w-0 flex-1">
          {(title || pill) && (
            <div className="flex items-start justify-between gap-2">
              {title && <span className="orb-body-strong text-orb-ink">{title}</span>}
              {pill && <Pill tone={pill.tone || (tone === 'info' ? 'tint' : 'yellow')}>{pill.label}</Pill>}
            </div>
          )}
          {body && <p className={cx('orb-small text-orb-secondary', title && 'mt-1')}>{body}</p>}
          {action && <div className="mt-2">{action}</div>}
        </div>
      </div>
    </div>
  );
}
