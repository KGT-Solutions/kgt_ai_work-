import { useEffect } from 'react';

// Centred toast pill (DS "Toast (centred pill)"). A dark pill with a message and
// an optional action (e.g. Undo), centred above the tab bar; auto-dismisses.
//
// props: open, message, actionLabel, onAction, onClose, duration (ms, default 6000)
export default function Toast({ open, message, actionLabel, onAction, onClose, duration = 6000 }) {
  useEffect(() => {
    if (!open) return undefined;
    const id = setTimeout(() => onClose?.(), duration);
    return () => clearTimeout(id);
  }, [open, duration]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4 bottom-[calc(72px+env(safe-area-inset-bottom))] lg:bottom-6"
      role="status"
      aria-live="polite"
    >
      <div className="pointer-events-auto flex max-w-full items-center gap-4 rounded-full bg-orb-ink py-3 pl-4 pr-3 shadow-orb-pop">
        <span className="min-w-0 truncate orb-small-medium text-orb-white">{message}</span>
        {actionLabel && (
          <button
            type="button"
            onClick={() => { onAction?.(); onClose?.(); }}
            className="shrink-0 rounded-full px-2 py-0.5 orb-small-medium text-orb-yellow hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-yellow"
          >
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}
