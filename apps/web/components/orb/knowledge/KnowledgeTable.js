import { useState } from 'react';
import { Card, Pill, Button, Chip, MobileIcon, cx } from '..';
import { IconFile, IconSearch, IconChevronRight, IconGlobe, IconPen, IconGrid, IconClose } from '../icons';

// Leading row icon by document origin (same split as the source tabs).
const ORIGIN_ICON = { website: IconGlobe, file: IconFile, written: IconPen, catalog: IconGrid };

// Hoisted to module scope: defining these inside KnowledgeTable re-created them as
// new component types on every keystroke, remounting the search <Input> and losing
// focus after one character.
function Tabs({ tabs, activeTab, onTab, className }) {
  return (
    <div className={className}>
      {tabs.map((t) => (
        <Chip key={t.key} selected={activeTab === t.key} count={t.count} onClick={() => onTab?.(t.key)} className="shrink-0">{t.label}</Chip>
      ))}
    </div>
  );
}
// A purpose-built compact search field. Deliberately NOT the shared Orb <Input>:
// that component's base height/padding (h-12 lg:h-[38px], lg:px-3) are responsive
// and kept overriding the compact overrides, which caused the icon/text overlap
// and height mismatch. A plain styled input gives full, conflict-free control.
function SearchBox({ search, onSearch, className }) {
  return (
    <div className={cx('relative', className)}>
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-orb-tertiary"><IconSearch size={15} /></span>
      <input
        type="text"
        value={search}
        onChange={(e) => onSearch?.(e.target.value)}
        placeholder="Search entries"
        aria-label="Search entries"
        className="h-9 w-full rounded-lg border border-orb-stroke bg-orb-white pl-9 pr-8 text-[16px] text-orb-ink placeholder:text-orb-tertiary focus:border-orb-ink focus:outline-none focus:ring-1 focus:ring-orb-ink lg:h-8 lg:text-[13px]"
      />
      {search && (
        <button
          type="button" onClick={() => onSearch?.('')} aria-label="Clear search"
          className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-orb-tertiary transition-colors hover:bg-orb-subtle hover:text-orb-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink"
        >
          <IconClose size={13} />
        </button>
      )}
    </div>
  );
}

// "Knowledge Orb can use" — tabs + search, then the entries.
//   • desktop: a table; a row expands inline to show its content.
//   • mobile (2A): the table becomes stacked entry rows (title, source, category
//     pill, characters · date) and a ⋯ button that opens the row sheet (onMenu).
// props: subtitle, tabs [{key,label,count}], activeTab, onTab, search, onSearch,
//        entries [{ id, title, sub, category:{label,tone}, usedBy, chars, added, status?, content }],
//        loading, error, footerNote, onLoadMore, onMenu(entry)
export default function KnowledgeTable({
  subtitle, tabs = [], activeTab, onTab, search, onSearch, entries = [], loading, error, footerNote, onLoadMore, onMenu
}) {
  const [expanded, setExpanded] = useState(null);

  return (
    <Card
      title="Knowledge Orb can use"
      subtitle={subtitle}
      headerRight={
        // Desktop: tabs + search in the header. Mobile: see the body filter row below.
        <div className="hidden flex-wrap items-center justify-end gap-2 lg:flex">
          <Tabs tabs={tabs} activeTab={activeTab} onTab={onTab} className="flex flex-wrap gap-2" />
          <SearchBox search={search} onSearch={onSearch} className="w-56" />
        </div>
      }
    >
      {/* Mobile filter row — chip tabs scroll sideways, search full width */}
      <div className="mb-4 flex flex-col gap-3 lg:hidden">
        <Tabs tabs={tabs} activeTab={activeTab} onTab={onTab} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" />
        <SearchBox search={search} onSearch={onSearch} className="w-full" />
      </div>

      <div className="overflow-hidden rounded-xl border border-orb-hairline">
        {/* Column header — desktop only */}
        <div className="hidden grid-cols-[1fr_200px_110px_80px_32px] items-center gap-3 bg-orb-subtle px-4 py-2.5 lg:grid">
          {['Entry', 'Category', 'Characters', 'Added', ''].map((h, i) => (
            <span key={i} className="orb-heading text-orb-secondary">{h}</span>
          ))}
        </div>

        {loading ? (
          <div className="divide-y divide-orb-hairline">
            {[0, 1, 2].map((i) => <div key={i} className="h-[52px] animate-pulse bg-orb-subtle/40" />)}
          </div>
        ) : error ? (
          <p className="px-4 py-8 text-center orb-small text-red-600">{error}</p>
        ) : entries.length === 0 ? (
          <p className="px-4 py-8 text-center orb-small text-orb-secondary">No entries yet — scan your website, upload files, or write an entry.</p>
        ) : (
          <ul className="divide-y divide-orb-hairline">
            {entries.map((e) => {
              const open = expanded === e.id;
              const RowIcon = ORIGIN_ICON[e.origin] || IconFile;
              return (
                <li key={e.id}>
                  {/* Mobile row — stacked; ⋯ opens the row sheet */}
                  <div className="flex items-start gap-3 px-4 py-3 lg:hidden">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-orb-subtle text-orb-ink"><RowIcon size={16} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate orb-body-strong text-orb-ink">{e.title}</p>
                      <p className="truncate orb-small text-orb-secondary">{e.sub}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <Pill tone={e.category.tone || 'neutral'}>{e.category.label}</Pill>
                        {e.status && <Pill tone={e.status.tone || 'yellow'}>{e.status.label}</Pill>}
                        <span className="orb-small text-orb-tertiary">{e.chars} chars · {e.added}</span>
                      </div>
                    </div>
                    <button
                      type="button" onClick={() => onMenu?.(e)} aria-label={`Options for ${e.title}`}
                      className="-mr-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-orb-secondary hover:bg-orb-subtle hover:text-orb-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-orb-ink"
                    >
                      <MobileIcon name="more" size={20} />
                    </button>
                  </div>

                  {/* Desktop row — table grid; click expands content inline */}
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : e.id)}
                    aria-expanded={open}
                    className="hidden w-full grid-cols-[1fr_200px_110px_80px_32px] items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-orb-subtle/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orb-ink lg:grid"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-orb-subtle text-orb-ink"><RowIcon size={16} /></span>
                      <div className="min-w-0">
                        <p className="truncate orb-body-strong text-orb-ink">{e.title}</p>
                        <p className="truncate orb-small text-orb-secondary">{e.sub}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Pill tone={e.category.tone || 'neutral'}>{e.category.label}</Pill>
                      {e.usedBy && <Pill tone="outline">{e.usedBy}</Pill>}
                    </div>
                    <span className="orb-body text-orb-secondary">{e.chars}</span>
                    <span className="orb-body text-orb-secondary">{e.added}</span>
                    <span className={cx('flex justify-end text-orb-tertiary transition-transform', open ? 'rotate-90' : '')}><IconChevronRight size={16} /></span>
                  </button>
                  {open && (
                    <div className="hidden border-t border-orb-hairline bg-orb-subtle/30 px-4 py-3 lg:block">
                      <pre className="max-h-72 overflow-auto whitespace-pre-wrap font-mono text-[12.5px] leading-relaxed text-orb-secondary">{e.content}</pre>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <span className="orb-small text-orb-secondary">{footerNote}</span>
        {onLoadMore && <Button onClick={onLoadMore}>Show more</Button>}
      </div>
    </Card>
  );
}
