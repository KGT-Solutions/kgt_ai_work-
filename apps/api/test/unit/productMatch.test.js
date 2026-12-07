const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { matchProducts, isProductListingIntent, productIntent, isProductFollowUp } = require('../../src/services/shared/productMatch');
const prisma = require('../../src/lib/prisma');
const { matchCatalogProducts } = require('../../src/services/catalogIngest');

const PRODUCTS = [
  { id: '1', name: 'Blue Hoodie', sku: 'BH-1', price: '$40', description: 'Cozy', imageUrl: 'https://img/bh.png' },
  { id: '2', name: 'Red Cap', sku: 'RC-2', price: '$15', description: '', imageUrl: null },
  { id: '3', name: 'Pen', sku: 'P-9', price: '$2', description: '', imageUrl: null }
];

describe('productMatch: matchProducts', () => {
  test('matches by product name and returns the full card fields', () => {
    const cards = matchProducts(PRODUCTS, 'Do you have the Blue Hoodie in stock?');
    assert.equal(cards.length, 1);
    assert.deepEqual(cards[0], { sku: 'BH-1', name: 'Blue Hoodie', price: '$40', description: 'Cozy', imageUrl: 'https://img/bh.png', productUrl: null });
  });

  test('matches by SKU, hyphens and case ignored', () => {
    assert.equal(matchProducts(PRODUCTS, 'what about rc-2?')[0].sku, 'RC-2');
  });

  test('matches a distinctive word of a multi-word name (brand/type query)', () => {
    // "do you have Pranaa?" style: a brand/type token, not the full name.
    assert.equal(matchProducts(PRODUCTS, 'do you have any Hoodie?')[0].sku, 'BH-1');
    assert.equal(matchProducts([{ id: '9', name: 'Pranaa Scarf', sku: 'PR-1' }], 'tell me about Pranaa')[0].sku, 'PR-1');
  });

  test('a fuzzy/typo and a plural still match above threshold', () => {
    assert.equal(matchProducts(PRODUCTS, 'how much is the hoodee?')[0].sku, 'BH-1'); // 1-char typo
    assert.equal(matchProducts([{ id: '9', name: 'Cap', sku: 'C-1' }], 'do you sell caps?')[0].sku, 'C-1'); // plural
  });

  test('matches both a SKU mention and a name mention in one query', () => {
    const skus = matchProducts(PRODUCTS, 'The Blue Hoodie is like SKU RC-2', { limit: 2 }).map((c) => c.sku);
    assert.equal(skus.length, 2);
    assert.ok(skus.includes('BH-1') && skus.includes('RC-2'));
  });

  test('below the 60% threshold is dropped: a stray adjective does not match', () => {
    // "blue" alone is only half of "Blue Hoodie" and 1/3 of the query → < 0.6.
    assert.equal(matchProducts(PRODUCTS, 'I feel a bit blue this morning').length, 0);
    // "Pen" must not fire on "open"/"happening".
    assert.equal(matchProducts(PRODUCTS, 'Please open the happening window').length, 0);
    assert.equal(matchProducts(PRODUCTS, 'I need a Pen please')[0].sku, 'P-9');
  });

  test('de-duplicates and caps at the limit', () => {
    const cards = matchProducts(PRODUCTS, 'Blue Hoodie Blue Hoodie Red Cap Pen', { limit: 2 });
    assert.equal(cards.length, 2);
    assert.equal(new Set(cards.map((c) => c.sku)).size, 2);
  });

  test('empty text or empty catalog yields no cards', () => {
    assert.deepEqual(matchProducts(PRODUCTS, '   '), []);
    assert.deepEqual(matchProducts([], 'Blue Hoodie'), []);
  });

  test('listIntent fills with the first products even when none are named', () => {
    const cards = matchProducts(PRODUCTS, 'list products', { listIntent: true, limit: 2 });
    assert.equal(cards.length, 2);
    assert.deepEqual(cards.map((c) => c.sku), ['BH-1', 'RC-2']); // catalog order
  });

  test('listIntent still puts a named match first, then fills', () => {
    const cards = matchProducts(PRODUCTS, 'show me the Red Cap and other products', { listIntent: true, limit: 2 });
    assert.equal(cards[0].sku, 'RC-2');
    assert.equal(cards.length, 2);
  });

  test('listIntent fill prefers products with a real image, keeping cards visual', () => {
    // Image-less items come first in catalog order, but the top-up should
    // surface the one WITH an image so the card grid renders real thumbnails.
    const catalog = [
      { id: '1', name: 'No Pic One', sku: 'N-1', imageUrl: null },
      { id: '2', name: 'No Pic Two', sku: 'N-2', imageUrl: '' },
      { id: '3', name: 'Has Pic', sku: 'H-3', imageUrl: 'https://img/h.png' }
    ];
    assert.equal(matchProducts(catalog, 'list products', { listIntent: true, limit: 1 })[0].sku, 'H-3');
    // When the limit allows image-less items too, they still fill the rest.
    assert.deepEqual(
      matchProducts(catalog, 'list products', { listIntent: true, limit: 3 }).map((c) => c.sku),
      ['H-3', 'N-1', 'N-2'] // image-first, then catalog order within each group
    );
  });
});

describe('productMatch: isProductListingIntent', () => {
  test('catches listing / browse / "do you sell" phrasings', () => {
    ['list products', 'show me your products', 'what items do you have', 'do you sell shoes', 'browse the catalog', 'see all courses']
      .forEach((q) => assert.ok(isProductListingIntent(q), q));
  });

  test('does not fire on non-catalog questions', () => {
    ["what's your refund policy?", 'do you have a privacy policy', 'how do I reset my password', 'where are you located']
      .forEach((q) => assert.ok(!isProductListingIntent(q), q));
  });
});

describe('productMatch: productIntent (one detector, English + Hindi)', () => {
  test('English: a specific product\'s existence / stock / price is "named"', () => {
    ['do you have Pranaa?', 'is the 2 kg tub available?', 'does it come in stock',
      'I want to buy the blue hoodie', "what's the price of the tub", 'show me the Pranaa', 'can you recommend one',
      'is Pranaa available on Amazon?', 'is the hoodie available in blue?']
      .forEach((q) => assert.equal(productIntent(q), 'named', q));
  });

  test('English: browse / "do you sell" is "listing" (drives the catalog top-up)', () => {
    ['list products', 'show me your products', 'do you sell protein', 'browse the catalog']
      .forEach((q) => assert.equal(productIntent(q), 'listing', q));
  });

  test('a named-product query never drives the listing top-up', () => {
    ['do you have Pranaa?', 'do you have the blue hoodie', 'Pranaa milega?'].forEach((q) => {
      assert.equal(productIntent(q), 'named', q);
      assert.ok(!isProductListingIntent(q), q);
    });
  });

  test('bare "available" about a person, place or time is NOT product intent', () => {
    ['is your office available on weekends?', 'is someone available to talk?', 'are you available for a call?',
      'is support available 24/7?', 'is a doctor available after 6pm?', 'is the team available between 9 and 5?',
      'kya aap available ho?']
      .forEach((q) => assert.equal(productIntent(q), null, q));
  });

  test('Hindi in Devanagari: same intents as English', () => {
    ['क्या Pranaa उपलब्ध है?', 'Pranaa मिलेगा?', 'इसकी कीमत क्या है?', 'मुझे यह खरीदना है', 'क्या आपके पास Pranaa है?', 'Pranaa दिखाओ']
      .forEach((q) => assert.equal(productIntent(q), 'named', q));
    ['अपने सारे प्रोडक्ट दिखाओ', 'आप क्या बेचते हैं?', 'सभी उत्पाद की सूची']
      .forEach((q) => assert.equal(productIntent(q), 'listing', q));
  });

  test('romanized Hindi: same intents as English', () => {
    ['Pranaa milega?', 'kya Pranaa uplabdh hai', 'iski keemat kya hai', 'blue hoodie kitne ka hai',
      'mujhe Pranaa kharidna hai', 'kya aapke paas Pranaa hai?', 'Pranaa dikhao']
      .forEach((q) => assert.equal(productIntent(q), 'named', q));
    ['aapke saare products dikhao', 'aap kya bechte ho?', 'sabhi courses batao']
      .forEach((q) => assert.equal(productIntent(q), 'listing', q));
  });

  test('no intent on clearly non-product questions, in either language', () => {
    // "do you have a privacy policy" still reads as 'named' via "do you have";
    // harmless: nothing in the catalog matches it, so no cards exist to keep.
    ['how do I reset my password', 'where are you located', "what's your refund policy?",
      'can I speak to a human', 'mera password reset kaise karu', 'आपका ऑफिस कहाँ है?', '', null]
      .forEach((q) => assert.equal(productIntent(q), null, String(q)));
  });
});

describe('productMatch: isProductFollowUp', () => {
  test('catches follow-ups that refer to previously shown items without naming them', () => {
    ['link as well', 'give me their links', 'show images of those', 'can I see pictures?',
      'send me the urls', 'how about a photo', 'can I buy those', 'I want to purchase them', 'thumbnails please']
      .forEach((q) => assert.ok(isProductFollowUp(q), q));
  });

  test('does not fire on a brand-new, unrelated question (no stale carryover)', () => {
    ['more about your refund policy', 'what are your opening hours', 'how do I reset my password',
      'tell me about shipping', 'is there a discount']
      .forEach((q) => assert.ok(!isProductFollowUp(q), q));
  });
});

describe('catalogIngest: matchCatalogProducts (tenant-scoped loader)', () => {
  let realFindMany;
  beforeEach(() => {
    realFindMany = prisma.productCatalog.findMany;
    prisma.productCatalog.findMany = async ({ where }) => (where.tenantId === 't1' ? PRODUCTS : []);
  });
  afterEach(() => { prisma.productCatalog.findMany = realFindMany; });

  test('loads the tenant\'s products and matches against the text', async () => {
    const cards = await matchCatalogProducts('t1', 'price of the Blue Hoodie?');
    assert.equal(cards[0].sku, 'BH-1');
  });

  test('a tenant with no catalog gets no cards', async () => {
    assert.deepEqual(await matchCatalogProducts('other', 'Blue Hoodie'), []);
  });
});
