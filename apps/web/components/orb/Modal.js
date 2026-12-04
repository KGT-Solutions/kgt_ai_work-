import { Dialog, DialogPanel, DialogBackdrop, DialogTitle } from '@headlessui/react';
import { IconClose } from './icons';

// Dialog (Figma "Dialog · …"). Built on Headless UI Dialog: focus trap, Esc/scrim
// close. Header (title + optional description + close), scrollable body, optional
// footer.
//   • desktop (lg): a centred card (scrim + fade/scale in).
//   • mobile (DS "Dialog → bottom sheet"): rises from the bottom with a drag handle.
//
// props: open, onClose, title, description, footer, children, width (px, desktop)
export default function Modal({ open, onClose, title, description, footer, children, width = 520 }) {
  return (
    <Dialog open={open} onClose={onClose} className="relative z-40">
      <DialogBackdrop transition className="fixed inset-0 bg-orb-ink/30 duration-200 ease-out data-[closed]:opacity-0" />
      <div className="fixed inset-0 flex items-end justify-center lg:items-center lg:p-4">
        <DialogPanel
          transition
          style={{ maxWidth: width }}
          className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-[20px] border border-orb-hairline bg-orb-white shadow-orb-panel duration-200 ease-out data-[closed]:translate-y-full lg:max-h-[calc(100vh-2rem)] lg:rounded-2xl lg:data-[closed]:translate-y-0 lg:data-[closed]:scale-95 lg:data-[closed]:opacity-0"
        >
          <div className="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-orb-stroke/50 lg:hidden" aria-hidden="true" />
          <div className="flex items-start gap-4 px-6 pb-4 pt-4 lg:pt-6">
            <div className="min-w-0 flex-1">
              <DialogTitle className="orb-card-title text-orb-ink">{title}</DialogTitle>
              {description && <p className="mt-1 orb-small text-orb-secondary">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-1 flex size-7 shrink-0 items-center justify-center rounded-lg text-orb-secondary transition-colors hover:bg-orb-subtle hover:text-orb-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink"
            >
              <IconClose size={16} />
            </button>
          </div>
          <div className="orb-scrollbar flex-1 overflow-y-auto px-6 pb-3 pt-1">{children}</div>
          {footer && <div className="border-t border-orb-hairline px-6 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] lg:pb-4">{footer}</div>}
        </DialogPanel>
      </div>
    </Dialog>
  );
}
