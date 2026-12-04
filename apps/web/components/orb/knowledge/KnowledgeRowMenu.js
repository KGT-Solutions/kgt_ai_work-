import { useState } from 'react';
import { Sheet, MobileIcon } from '..';

// Row ⋯ menu (2B.9) + confirm delete (2B.11) — both bottom sheets, built on Sheet.
// The ⋯ on a mobile Knowledge row opens the action menu; "Delete" opens the confirm,
// where Delete is an explicit action with Cancel directly beneath it.
//
// props: entry ({ id, title, chars } | null = closed), onClose, onEdit(entry), onDelete(entry)
export default function KnowledgeRowMenu({ entry, onClose, onEdit, onDelete }) {
  const [confirming, setConfirming] = useState(false);
  const open = Boolean(entry);
  const closeAll = () => { setConfirming(false); onClose?.(); };

  return (
    <>
      {/* 2B.9 — action menu (56-tall rows) */}
      <Sheet open={open && !confirming} onClose={closeAll} title={entry?.title}>
        <ul className="-mt-1 divide-y divide-orb-hairline">
          <li>
            <button type="button" onClick={() => { onEdit?.(entry); closeAll(); }} className="flex h-14 w-full items-center gap-3 text-left focus:outline-none">
              <MobileIcon name="edit" size={20} className="text-orb-secondary" />
              <span className="orb-body-strong text-orb-ink">Edit text or category</span>
            </button>
          </li>
          <li>
            <button type="button" onClick={() => setConfirming(true)} className="flex h-14 w-full items-center gap-3 text-left focus:outline-none">
              <MobileIcon name="trash" size={20} className="text-orb-secondary" />
              <span className="orb-body-strong text-orb-ink">Delete</span>
            </button>
          </li>
        </ul>
      </Sheet>

      {/* 2B.11 — confirm delete (Delete is explicit; Cancel sits right under it) */}
      <Sheet
        open={open && confirming}
        onClose={closeAll}
        title={entry ? `Delete “${entry.title}”?` : ''}
        actionLabel="Delete entry"
        actionIcon={<MobileIcon name="trash" size={18} />}
        onAction={() => { onDelete?.(entry); closeAll(); }}
        secondaryLabel="Cancel"
        secondaryVariant="button"
        onSecondary={closeAll}
      >
        <p className="orb-body text-orb-secondary">
          Orb stops using its {entry?.chars || ''} characters from the next chat. You can’t undo this.
        </p>
      </Sheet>
    </>
  );
}
