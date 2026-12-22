// Where a piece of knowledge came from, and which knowledge an answer used.
//
// Every TenantDocument records its origin (website / file / written / catalog),
// plus the file name of an upload and who added it. The Documents page shows
// these as icons, and each assistant ChatMessage keeps a snapshot of the
// documents its answer was drawn from (ChatMessage.sources), shown under the
// answer in the tenant's transcript. Visitors never see either.

const ORIGINS = ['website', 'file', 'written', 'catalog'];
const ADDED_VIA = ['write', 'ticket', 'improvement', 'upload', 'crawl', 'signup', 'sync', 'catalog'];
const MAX_AUTHOR_LEN = 120;
const MAX_FILE_LEN = 255;
// How many documents an answer lists: the one the model cited, then the next best.
const MAX_ANSWER_SOURCES = 3;

const clip = (s, n) => (s == null ? null : String(s).trim().slice(0, n) || null);

/**
 * Who is adding knowledge in this request, for TenantDocument.authorName:
 * the signed-in company user (name, else email), or a KGT staff operator.
 * @param {import('express').Request} req
 * @returns {string|null}
 */
function authorOf(req) {
  if (req?.tenantUser) return clip(req.tenantUser.name || req.tenantUser.email, MAX_AUTHOR_LEN);
  if (req?.operator) return clip(`KGT staff · ${req.operator.name || req.operator.email || 'operator'}`, MAX_AUTHOR_LEN);
  return null;
}

/** An origin value from a request, or null when it isn't one we know. */
const parseOrigin = (v) => (ORIGINS.includes(v) ? v : null);

/** Source fields for a document created from an upload. */
const fileSource = (fileName, req) => ({ origin: 'file', sourceFile: clip(fileName, MAX_FILE_LEN), authorName: authorOf(req), addedVia: 'upload' });

/** Source fields for a document a person typed (Write tab, ticket answer, Improvement fix). */
const writtenSource = (req, addedVia = 'write') => ({ origin: 'written', authorName: authorOf(req), addedVia: ADDED_VIA.includes(addedVia) ? addedVia : 'write' });

/** Source fields for a crawled page. */
const websiteSource = (req, addedVia = 'crawl') => ({ origin: 'website', authorName: authorOf(req), addedVia });

/**
 * The documents an answer was drawn from, as stored on ChatMessage.sources:
 * the excerpt the model cited first (cited: true), then the next best-ranked
 * excerpts from other documents, up to MAX_ANSWER_SOURCES. One entry per
 * document. A snapshot of title/origin/file/author so the transcript still
 * reads after the document is edited or deleted.
 * @param {Array<{ chunk: object }>} ranked the excerpts the model was given, best first
 * @param {number|null} citedIndex which of them the model said it used
 * @returns {object[]|null}
 */
function answerSources(ranked, citedIndex = null) {
  if (!Array.isArray(ranked) || !ranked.length) return null;
  const ordered = citedIndex != null && ranked[citedIndex]
    ? [ranked[citedIndex], ...ranked.filter((_, i) => i !== citedIndex)]
    : ranked;
  const seen = new Set();
  const out = [];
  for (const [i, entry] of ordered.entries()) {
    const chunk = entry?.chunk;
    if (!chunk) continue;
    const key = chunk.documentId || chunk.chunkKey || chunk.title;
    if (seen.has(key)) continue;
    seen.add(key);
    const doc = chunk.source || {};
    out.push({
      documentId: chunk.documentId || null,
      title: doc.title || chunk.title || null,
      section: chunk.title && chunk.title !== doc.title ? chunk.title : null,
      origin: doc.origin || (doc.sourceUrl ? 'website' : null),
      sourceUrl: doc.sourceUrl || null,
      sourceFile: doc.sourceFile || null,
      authorName: doc.authorName || null,
      category: chunk.category || null,
      cited: i === 0 && citedIndex != null
    });
    if (out.length >= MAX_ANSWER_SOURCES) break;
  }
  return out.length ? out : null;
}

/** The catalog entry added to an answer's sources when product cards were shown. */
const catalogSource = (count) => ({ origin: 'catalog', title: 'Product catalog', products: count });

/** One readable line per source, for the CSV export. */
function sourcesText(sources) {
  if (!Array.isArray(sources) || !sources.length) return '';
  const LABEL = { website: 'Website', file: 'Document', written: 'Written', catalog: 'Product catalog' };
  return sources.map((s) => {
    if (s.origin === 'catalog') return `Product catalog${s.products ? ` (${s.products} products)` : ''}`;
    const where = s.origin === 'website' ? s.sourceUrl : s.origin === 'file' ? s.sourceFile : s.origin === 'written' ? s.authorName : null;
    return `${LABEL[s.origin] || 'Document'}: ${s.title || 'Untitled'}${where ? ` (${where})` : ''}`;
  }).join(' | ');
}

// File extension → document type, for uploads (see fileIngest.js DOC_EXTENSIONS).
const FILE_TYPES = { '.pdf': 'pdf', '.docx': 'word', '.txt': 'text', '.md': 'text', '.markdown': 'text' };

/**
 * One display type per document, worked out from what is already stored:
 * website | pdf | word | text | file | written | catalog | other.
 * 'file' is an upload whose extension isn't recognised; 'other' is an older
 * document saved before origins were recorded and with no URL.
 * @param {{ origin?: string|null, sourceFile?: string|null, sourceUrl?: string|null }} doc
 * @returns {string}
 */
function docType(doc) {
  const origin = doc?.origin || (doc?.sourceUrl ? 'website' : null);
  if (origin === 'file') {
    const m = /\.[a-z0-9]+$/i.exec(String(doc.sourceFile || ''));
    return (m && FILE_TYPES[m[0].toLowerCase()]) || 'file';
  }
  return origin && ORIGINS.includes(origin) ? origin : 'other';
}

/**
 * A document row plus its display type and pageCount (the uploaded PDF's page
 * total from TenantDocument.sourcePageCount; null for everything else and for
 * PDFs uploaded before it was recorded). The raw column name is not sent.
 * Anything that isn't an object passes through unchanged.
 */
const withDocType = (doc) => {
  if (!doc || typeof doc !== 'object') return doc;
  const { sourcePageCount, ...rest } = doc;
  return { ...rest, type: docType(doc), pageCount: sourcePageCount || null };
};

module.exports = {
  ORIGINS, ADDED_VIA, MAX_ANSWER_SOURCES,
  authorOf, parseOrigin, fileSource, writtenSource, websiteSource,
  answerSources, catalogSource, sourcesText, docType, withDocType
};
