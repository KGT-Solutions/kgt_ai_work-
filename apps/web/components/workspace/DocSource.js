import Link from 'next/link';
import { useRouter } from 'next/router';
import { categoryLabel } from '../../lib/documentCategories';
import { cx } from '../ui';
import { IconCart, IconDocs, IconGlobe, IconUser } from '../ui/icons';

// Where a piece of knowledge came from (TenantDocument.origin, see
// apps/api/src/services/shared/docSource.js): an icon + label on the Documents
// page, and the "Answered from" line under each answer in a transcript.

export const ORIGINS = {
  website: { label: 'Website', icon: IconGlobe, tone: 'text-sky-300', chip: 'border-sky-400/25 bg-sky-400/10 text-sky-200' },
  file: { label: 'Document', icon: IconDocs, tone: 'text-amber-300', chip: 'border-amber-400/25 bg-amber-400/10 text-amber-200' },
  written: { label: 'Written by team', icon: IconUser, tone: 'text-violet-300', chip: 'border-violet-400/25 bg-violet-400/10 text-violet-200' },
  catalog: { label: 'Product catalog', icon: IconCart, tone: 'text-emerald-300', chip: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200' }
};
// A document from before source tracking that couldn't be classified.
const UNKNOWN = { label: 'Document', icon: IconDocs, tone: 'text-fg-3', chip: 'border-white/10 bg-white/[0.04] text-fg-2' };

export const originOf = (doc) => doc?.origin || (doc?.sourceUrl ? 'website' : null);
export const originMeta = (origin) => ORIGINS[origin] || UNKNOWN;

const VIA = {
  write: 'Write tab', ticket: 'answer to a ticket', improvement: 'fix from Improvements', upload: 'upload',
  crawl: 'website import', signup: 'signup', sync: 'website sync', catalog: 'product catalog'
};

/** The address as a link target only when it is a web page (never javascript: or data:). */
export const safeHref = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u.trim()) ? u.trim() : null);

const shortUrl = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

/** The source as a short one-liner: the page, the file, or who wrote it. */
export function originDetail(doc) {
  const origin = originOf(doc);
  if (origin === 'website') return shortUrl(doc.sourceUrl);
  if (origin === 'file') return doc.sourceFile || 'Uploaded file';
  if (origin === 'written') {
    const via = VIA[doc.addedVia];
    return `${doc.authorName ? `Written by ${doc.authorName}` : 'Written by your team'}${via && doc.addedVia !== 'write' ? ` · ${via}` : ''}`;
  }
  if (origin === 'catalog') return 'Products you added';
  return 'Added before source tracking';
}

/** A round icon tile for a document row. */
export function OriginIcon({ origin, className = '' }) {
  const m = originMeta(origin);
  const Icon = m.icon;
  return (
    <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03]', m.tone, className)} title={m.label}>
      <Icon className="h-4 w-4" />
    </span>
  );
}

/** A small pill: icon + label ("Website", "Document", "Written by team"). */
export function OriginChip({ origin, label, className = '' }) {
  const m = originMeta(origin);
  const Icon = m.icon;
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium', m.chip, className)}>
      <Icon className="h-3 w-3" />{label || m.label}
    </span>
  );
}

// "FAQ (Website)", "Policies (Document)", "FAQ (Written by Riya)".
function sourceHeading(s) {
  if (s.origin === 'catalog') return 'Product catalog';
  const cat = s.category ? categoryLabel(s.category) : 'Knowledge';
  const where = s.origin === 'written' ? (s.authorName ? `Written by ${s.authorName}` : 'Written by team') : originMeta(s.origin).label;
  return `${cat} (${where})`;
}

/**
 * "Answered from" under an assistant reply: the documents the answer was drawn
 * from, the one the bot cited first. Each opens its document on the client
 * dashboard; a website source also links to the page.
 * sources: ChatMessage.sources (see docSource.answerSources).
 */
export function AnswerSources({ sources, className = '' }) {
  const router = useRouter();
  if (!Array.isArray(sources) || !sources.length) return null;
  const canOpen = !!router?.pathname?.startsWith('/dashboard');
  return (
    <div className={cx('mt-2 border-t border-white/[0.06] pt-1.5', className)}>
      <p className="text-[10px] font-medium uppercase tracking-wide text-fg-3">Answered from</p>
      <ul className="mt-1 space-y-1">
        {sources.map((s, i) => {
          const m = originMeta(s.origin);
          const Icon = m.icon;
          const title = s.origin === 'catalog'
            ? `${s.products || 0} product${s.products === 1 ? '' : 's'} shown`
            : [s.title, s.section].filter(Boolean).join(' › ');
          const detail = s.origin === 'website' ? shortUrl(s.sourceUrl) : s.origin === 'file' ? s.sourceFile : null;
          const inner = (
            <>
              <Icon className={cx('mt-0.5 h-3.5 w-3.5 shrink-0', m.tone)} />
              <span className="min-w-0">
                <span className="font-medium text-fg-2">{sourceHeading(s)}</span>
                {title && <span className="text-fg-3"> – {title}</span>}
                {detail && <span className="block truncate text-[11px] text-fg-3">{detail}</span>}
              </span>
              {s.cited && sources.length > 1 && <span className="ml-auto shrink-0 rounded-full bg-emerald-400/10 px-1.5 text-[10px] text-emerald-300">main</span>}
            </>
          );
          const rowCls = 'flex items-start gap-1.5 text-[12px] leading-snug';
          return (
            <li key={`${s.documentId || s.origin}-${i}`}>
              {canOpen && (s.documentId || s.origin === 'catalog') ? (
                <Link href={{ pathname: '/dashboard/documents', query: s.origin === 'catalog' ? { tab: 'catalog' } : { tab: 'documents', doc: s.documentId } }}
                  className={cx(rowCls, 'rounded hover:bg-white/[0.03]')} title="Open this document">{inner}</Link>
              ) : (
                <div className={rowCls}>{inner}</div>
              )}
              {s.origin === 'website' && safeHref(s.sourceUrl) && (
                <a href={safeHref(s.sourceUrl)} target="_blank" rel="noreferrer noopener" className="ml-5 text-[11px] text-brand-300 hover:underline">Open page ↗</a>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
