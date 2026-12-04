import { Dialog, DialogPanel, DialogBackdrop, DialogTitle } from '@headlessui/react';
import { IconClose } from './icons';
import Button from './Button';

// Reusable detail sheet (DS "Dialog → bottom sheet"). One component for every
// card's "details" view on Overview and beyond.
//   • mobile: a bottom sheet — drag handle, title + ×, scrollable body, a
//     full-width primary action on top and an optional secondary link below.
//   • desktop (lg): a centred dialog (max 520), same content.
// Built on Headless UI Dialog: focus trap, Esc / backdrop close, animated in.
//
// props:
//   open, onClose            — controlled visibility
//   title                    — sheet heading
//   children                 — the card-specific body
//   actionLabel, onAction    — primary button (omit to hide it)
//   actionIcon               — optional node before the primary label (e.g. trash)
//   actionDisabled, actionBusy
//   secondaryLabel, onSecondary — secondary action under the primary
//   secondaryVariant         — 'link' (text, default) | 'button' (full-width, e.g. Cancel)
//   maxWidth                 — desktop dialog width (px, default 520)
export default function Sheet({
  open, onClose, title, children,
  actionLabel, onAction, actionIcon, actionDisabled = false, actionBusy = false,
  secondaryLabel, onSecondary, secondaryVariant = 'link', maxWidth = 520
}) {
  const hasFooter = Boolean(actionLabel || secondaryLabel);
  return (
    <Dialog open={open} onClose={onClose} className="relative z-40">
      <DialogBackdrop transition className="fixed inset-0 bg-orb-ink/30 duration-200 ease-out data-[closed]:opacity-0" />
      <div className="fixed inset-0 flex items-end justify-center lg:items-center lg:p-4">
        <DialogPanel
          transition
          style={{ maxWidth }}
          className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-[20px] border border-orb-hairline bg-orb-white shadow-orb-panel duration-200 ease-out data-[closed]:translate-y-full lg:max-h-[calc(100vh-2rem)] lg:rounded-2xl lg:data-[closed]:translate-y-0 lg:data-[closed]:scale-95 lg:data-[closed]:opacity-0"
        >
          {/* Drag handle — mobile only */}
          <div className="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-orb-stroke/50 lg:hidden" aria-hidden="true" />

          <div className="flex items-start gap-4 px-5 pb-2 pt-3 lg:px-6 lg:pt-5">
            <DialogTitle className="min-w-0 flex-1 orb-card-title text-orb-ink">{title}</DialogTitle>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-1 flex size-8 shrink-0 items-center justify-center rounded-lg text-orb-secondary transition-colors hover:bg-orb-subtle hover:text-orb-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink lg:size-7"
            >
              <IconClose size={18} />
            </button>
          </div>

          <div className="orb-scrollbar flex-1 overflow-y-auto px-5 pb-2 pt-1 lg:px-6">{children}</div>

          {hasFooter && (
            <div className="flex flex-col items-center gap-3 border-t border-orb-hairline px-5 pb-6 pt-4 lg:px-6 lg:pb-5">
              {actionLabel && (
                <Button variant="primary" size="onb" onClick={onAction} disabled={actionDisabled || actionBusy} className="lg:w-full">
                  {actionIcon}{actionBusy ? 'Working…' : actionLabel}
                </Button>
              )}
              {secondaryLabel && (secondaryVariant === 'button' ? (
                <Button variant="secondary" size="onb" onClick={onSecondary} className="lg:w-full">{secondaryLabel}</Button>
              ) : (
                <button type="button" onClick={onSecondary} className="orb-small-medium text-orb-ink hover:underline focus:outline-none">
                  {secondaryLabel}
                </button>
              ))}
            </div>
          )}
        </DialogPanel>
      </div>
    </Dialog>
  );
}
