const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const {
  authorOf, parseOrigin, fileSource, writtenSource, websiteSource,
  answerSources, catalogSource, sourcesText, MAX_ANSWER_SOURCES
} = require('../../src/services/shared/docSource');
const { documentChunks } = require('../../src/domains/tenantProfile');

const chunk = (documentId, title, source, category = 'FAQ') => ({ chunk: { documentId, chunkKey: `${documentId}#0`, title, category, source } });

describe('docSource: where knowledge came from', () => {
  test('authorOf: company user name, else email; KGT staff are marked', () => {
    assert.equal(authorOf({ tenantUser: { name: 'Riya Sharma', email: 'r@x.com' } }), 'Riya Sharma');
    assert.equal(authorOf({ tenantUser: { name: null, email: 'r@x.com' } }), 'r@x.com');
    assert.equal(authorOf({ operator: { name: 'Asha' } }), 'KGT staff · Asha');
    assert.equal(authorOf({}), null);
  });

  test('source fields per way of adding', () => {
    const req = { tenantUser: { name: 'Riya' } };
    assert.deepEqual(fileSource('Return_Policy.pdf', req), { origin: 'file', sourceFile: 'Return_Policy.pdf', authorName: 'Riya', addedVia: 'upload' });
    assert.deepEqual(writtenSource(req), { origin: 'written', authorName: 'Riya', addedVia: 'write' });
    assert.deepEqual(writtenSource(req, 'ticket').addedVia, 'ticket');
    assert.deepEqual(writtenSource(req, 'bogus').addedVia, 'write');
    assert.equal(websiteSource(req).origin, 'website');
    assert.equal(parseOrigin('file'), 'file');
    assert.equal(parseOrigin('nope'), null);
  });

  test('documentChunks carry the document source onto every section', () => {
    const [c] = documentChunks({ id: 'd1', title: 'Returns', content: '## Window\n30 days.', origin: 'file', sourceFile: 'r.pdf', authorName: 'Riya' });
    assert.deepEqual(c.source, { title: 'Returns', origin: 'file', sourceUrl: null, sourceFile: 'r.pdf', authorName: 'Riya' });
    // An older crawled page with no origin is still a website source.
    const [w] = documentChunks({ id: 'd2', title: 'Ship', content: 'We ship.', sourceUrl: 'https://x.com/ship' });
    assert.equal(w.source.origin, 'website');
  });
});

describe('answerSources: what an answer was drawn from', () => {
  const web = { title: 'Shipping', origin: 'website', sourceUrl: 'https://x.com/ship' };
  const pdf = { title: 'Policies', origin: 'file', sourceFile: 'p.pdf' };
  const typed = { title: 'Sunday delivery', origin: 'written', authorName: 'Riya' };

  test('the cited excerpt comes first and is marked; one entry per document', () => {
    const ranked = [chunk('a', 'Rates', web), chunk('a', 'Zones', web), chunk('b', 'Returns', pdf), chunk('c', 'Sunday', typed)];
    const out = answerSources(ranked, 3);
    assert.equal(out[0].documentId, 'c');
    assert.equal(out[0].cited, true);
    assert.equal(out[0].authorName, 'Riya');
    assert.deepEqual(out.map((s) => s.documentId), ['c', 'a', 'b']);
    assert.ok(out.slice(1).every((s) => s.cited === false));
    assert.equal(out[1].section, 'Rates');
    assert.equal(out[1].sourceUrl, 'https://x.com/ship');
  });

  test('no citation: rank order, nothing marked cited; capped', () => {
    const ranked = ['a', 'b', 'c', 'd', 'e'].map((id) => chunk(id, id, pdf));
    const out = answerSources(ranked, null);
    assert.equal(out.length, MAX_ANSWER_SOURCES);
    assert.ok(out.every((s) => !s.cited));
  });

  test('nothing retrieved → null', () => {
    assert.equal(answerSources([], null), null);
    assert.equal(answerSources(undefined, null), null);
  });

  test('CSV text names each source', () => {
    const text = sourcesText([
      { origin: 'website', title: 'Shipping', sourceUrl: 'https://x.com/ship' },
      { origin: 'file', title: 'Policies', sourceFile: 'p.pdf' },
      { origin: 'written', title: 'Sunday', authorName: 'Riya' },
      catalogSource(4)
    ]);
    assert.equal(text, 'Website: Shipping (https://x.com/ship) | Document: Policies (p.pdf) | Written: Sunday (Riya) | Product catalog (4 products)');
    assert.equal(sourcesText(null), '');
  });
});
