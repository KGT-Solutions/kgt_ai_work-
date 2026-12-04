import { Dialog, DialogPanel, DialogBackdrop, DialogTitle } from '@headlessui/react';
import { IconClose } from './icons';
import { MobileIcon } from './mobileIcons';

// Side panel (desktop) / full-screen sub-page (mobile). Built on Headless UI
// Dialog: focus trap, Esc/scrim close, slide-in.
//   • desktop (lg): a right-side panel (default 520), header = title + optional
//     description + ×.
//   • mobile (DS "Side panel → full-screen page with Back"): fills the screen,
//     header = Back + title (the Sub top bar), the description moves into the body,
//     and the footer action bar sits above the home-indicator safe area.
//
// props: open, onClose, title, description, footer, children, width (px, desktop)
export default function Drawer({ open, onClose, title, description, footer, children, width = 520 }) {
  return (
    <Dialog open={open} onClose={onClose} className="relative z-40">
      <DialogBackdrop transition className="fixed inset-0 bg-orb-ink/30 duration-200 ease-out data-[closed]:opacity-0" />
      <div className="fixed inset-0 flex lg:left-auto lg:max-w-full lg:pl-10">
        <DialogPanel
          transition
          style={{ '--drawer-w': `${width}px` }}
          className="flex h-full w-full flex-col bg-orb-white shadow-orb-panel duration-200 ease-out data-[closed]:translate-x-full lg:w-[var(--drawer-w)] lg:max-w-[calc(100vw-2.5rem)]"
        >
          {/* Header — mobile: Back + title; desktop: title + description + × */}
          <div className="flex shrink-0 items-center gap-2 border-b border-orb-hairline px-3 py-3 lg:items-start lg:gap-4 lg:px-6 lg:py-5">
            <button
              type="button" onClick={onClose} aria-label="Back"
              className="flex size-9 shrink-0 items-center justify-center rounded-lg text-orb-ink transition-colors hover:bg-orb-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink lg:hidden"
            >
              <MobileIcon name="back" size={22} />
            </button>
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate orb-card-title text-orb-ink lg:whitespace-normal">{title}</DialogTitle>
              {description && <p className="mt-1 hidden orb-small text-orb-secondary lg:block">{description}</p>}
            </div>
            <button
              type="button" onClick={onClose} aria-label="Close"
              className="-mr-1 hidden size-7 shrink-0 items-center justify-center rounded-lg text-orb-secondary transition-colors hover:bg-orb-subtle hover:text-orb-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink lg:flex"
            >
              <IconClose size={16} />
            </button>
          </div>

          <div className="orb-scrollbar flex-1 overflow-y-auto px-4 py-4 lg:px-6 lg:py-5">
            {description && <p className="mb-4 orb-body text-orb-secondary lg:hidden">{description}</p>}
            {children}
          </div>

          {footer && (
            <div className="shrink-0 border-t border-orb-hairline px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:px-6 lg:py-4 lg:pb-4">
              {footer}
            </div>
          )}
        </DialogPanel>
      </div>
    </Dialog>
  );
}
