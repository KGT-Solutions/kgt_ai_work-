const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { dashboardLink } = require('../../src/services/teamAlerts');

// Where each alert email's "Open in the dashboard" button lands. Improvements
// lives in the Knowledge (Documents) section, not in Leads & Summaries.
describe('alert email dashboard links', () => {
  const saved = process.env.DASHBOARD_URL;
  afterEach(() => { if (saved === undefined) delete process.env.DASHBOARD_URL; else process.env.DASHBOARD_URL = saved; });

  test('improvements deep-link → Knowledge › Improvements with the session open', () => {
    process.env.DASHBOARD_URL = 'https://app.kgt.test/';
    assert.equal(dashboardLink('improvements', 'sess-1'), 'https://app.kgt.test/dashboard/documents?tab=improvements&session=sess-1');
    assert.equal(dashboardLink('improvements'), 'https://app.kgt.test/dashboard/documents?tab=improvements');
  });

  test('handoff alert → that visitor’s chat in Conversations', () => {
    process.env.DASHBOARD_URL = 'https://app.kgt.test';
    assert.equal(dashboardLink('sessions', 's2'), 'https://app.kgt.test/dashboard/conversations?session=s2');
    assert.equal(dashboardLink('sessions'), 'https://app.kgt.test/dashboard/conversations');
  });

  test('other alerts are unchanged', () => {
    process.env.DASHBOARD_URL = 'https://app.kgt.test';
    assert.equal(dashboardLink('leads', 's3'), 'https://app.kgt.test/dashboard/leads?view=leads&session=s3');
    assert.equal(dashboardLink('tickets', 's4'), 'https://app.kgt.test/dashboard/tickets');
  });

  test('no DASHBOARD_URL → no link', () => {
    delete process.env.DASHBOARD_URL;
    assert.equal(dashboardLink('improvements', 'x'), null);
  });
});
