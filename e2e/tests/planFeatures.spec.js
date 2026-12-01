// @ts-check
const { test, expect } = require('@playwright/test');
const { registerCompany, API } = require('../support/api');
const { signIn } = require('../support/ui');

// Scenario 6 — the paid chat features end to end, and the dashboard screens
// that had no browser coverage:
//   a self-signup company gets text chat only (photo, voice input and voice
//   conversation locked) → KGT staff switch Photo upload on in the staff
//   console → the company can now switch it on/off on its Guardrails page →
//   the widget's /theme follows each step. Then Overview, Usage, Tickets,
//   Documents (source labels) and a transcript's "Answered from" link.

const STAFF_EMAIL = process.env.E2E_STAFF_EMAIL || 'staff@e2e.test';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD || 'E2E-Staff-Password-1';

async function theme(company) {
  const res = await fetch(`${API}/api/v1/tenant-chat/${company.slug}/theme`, { headers: { 'x-tenant-api-key': company.apiKey } });
  expect(res.ok).toBe(true);
  const t = await res.json();
  return { images: t.imagesEnabled, voiceInput: t.voiceInputEnabled, voiceChat: t.speechToSpeechEnabled };
}

async function widgetChat(company, body) {
  const res = await fetch(`${API}/api/v1/tenant-chat/${company.slug}/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-tenant-api-key': company.apiKey }, body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`chat → ${res.status} ${JSON.stringify(data)}`);
  return data;
}

// Every page in this scenario must render without a JavaScript error.
function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

test('paid chat features: locked at signup, enabled by KGT staff, switched by the company', async ({ browser }) => {
  const company = await registerCompany({ label: 'plan' });
  const companyName = 'Northwind plan';
  const client = await browser.newPage();
  const clientErrors = collectErrors(client);

  await test.step('a self-signup company gets text chat only', async () => {
    expect(await theme(company)).toEqual({ images: false, voiceInput: false, voiceChat: false });
    await signIn(client, company);
    await client.getByRole('link', { name: 'Guardrails' }).click();
    for (const name of ['Photo upload', 'Voice input', 'Voice conversation']) {
      const sw = client.getByRole('switch', { name: `${name} off` });
      await expect(sw).toBeDisabled();
      await expect(sw).toHaveAttribute('aria-checked', 'false');
    }
    await expect(client.getByText('Not in your plan', { exact: true })).toHaveCount(3);
    // The voice allowance only applies to voice conversation, so it is locked too.
    await expect(client.getByText('Voice conversation is not in your plan')).toBeVisible();
    await expect(client.getByLabel('Minutes per month')).toBeDisabled();
  });

  const staff = await browser.newPage();
  const staffErrors = collectErrors(staff);
  await test.step('KGT staff switch Photo upload on for this company', async () => {
    await staff.goto('/admin/login');
    await staff.getByLabel('Email').fill(STAFF_EMAIL);
    await staff.locator('input[type="password"]').fill(STAFF_PASSWORD);
    await staff.getByRole('button', { name: 'Sign in' }).click();
    await expect(staff).toHaveURL(/\/admin(?!\/login)/);
    await staff.getByRole('link', { name: companyName, exact: true }).click();
    await expect(staff.getByText('Subscription features')).toBeVisible();
    for (const name of ['Photo upload', 'Voice input', 'Voice conversation']) {
      await expect(staff.getByRole('switch', { name: `${name} disabled` })).toHaveAttribute('aria-checked', 'false');
    }
    await staff.getByRole('switch', { name: 'Photo upload disabled' }).click();
    await expect(staff.getByText(`Photo upload enabled for ${companyName}.`)).toBeVisible();
    await staff.reload();
    await expect(staff.getByRole('switch', { name: 'Photo upload enabled' })).toHaveAttribute('aria-checked', 'true'); // saved
    await expect(staff.getByRole('switch', { name: 'Voice input disabled' })).toHaveAttribute('aria-checked', 'false'); // only that one
    expect(await theme(company)).toEqual({ images: true, voiceInput: false, voiceChat: false });
  });

  await test.step('the company sees it live, and can switch it off and on again', async () => {
    await client.reload();
    const photo = client.getByRole('switch', { name: /^Photo upload (on|off)$/ });
    await expect(photo).toBeEnabled();
    await expect(photo).toHaveAttribute('aria-checked', 'true'); // their own preference defaults to on
    await expect(client.getByText('Live', { exact: true })).toHaveCount(1);
    await expect(client.getByText('Not in your plan', { exact: true })).toHaveCount(2);
    await expect(client.getByRole('switch', { name: 'Voice input off' })).toBeDisabled();

    await photo.click();
    await expect(client.getByText('Photo upload turned off.')).toBeVisible();
    await expect(photo).toHaveAttribute('aria-checked', 'false');
    expect((await theme(company)).images).toBe(false);
    await client.reload();
    await expect(client.getByRole('switch', { name: 'Photo upload off' })).toHaveAttribute('aria-checked', 'false'); // saved
    await client.getByRole('switch', { name: 'Photo upload off' }).click();
    await expect(client.getByText('Photo upload turned on.')).toBeVisible();
    expect((await theme(company)).images).toBe(true);
  });

  await test.step('KGT staff take it away again: locked for the company whatever its own switch says', async () => {
    await staff.getByRole('switch', { name: 'Photo upload enabled' }).click();
    await expect(staff.getByText(`Photo upload disabled for ${companyName}.`)).toBeVisible();
    expect((await theme(company)).images).toBe(false);
    await client.reload();
    await expect(client.getByRole('switch', { name: 'Photo upload off' })).toBeDisabled();
    await expect(client.getByText('Not in your plan', { exact: true })).toHaveCount(3);
  });

  await test.step('staff can switch voice conversation on: the company\'s voice allowance unlocks', async () => {
    await staff.getByRole('switch', { name: 'Voice conversation disabled' }).click();
    await expect(staff.getByText(`Voice conversation enabled for ${companyName}.`)).toBeVisible();
    expect((await theme(company)).voiceChat).toBe(true);
    await client.reload();
    await expect(client.getByLabel('Minutes per month')).toBeEnabled();
    await expect(client.getByText('Voice conversation is not in your plan')).toHaveCount(0);
  });

  expect(clientErrors).toEqual([]);
  expect(staffErrors).toEqual([]);
});

test('Overview, Usage, Tickets, Documents and "Answered from" render for a company with chats', async ({ page }) => {
  const company = await registerCompany({ label: 'screens' });
  const errors = collectErrors(page);
  // A widget visitor whose question the documents answer: a stored answer with its sources.
  const answer = await widgetChat(company, { botType: 'support', query: 'How do I install the thermostat?' });
  expect(answer.handoff).toBeFalsy();
  await signIn(page, company);

  await test.step('Overview shows the traffic card', async () => {
    await expect(page.getByText('When visitors chat')).toBeVisible();
  });

  await test.step('Usage counts the conversation for the support bot', async () => {
    await page.getByRole('link', { name: 'Usage' }).click();
    await expect(page.getByRole('columnheader', { name: 'Conversations' })).toBeVisible();
    await expect(page.getByText(/1 conversations · 1 support · 0 sales/)).toBeVisible();
  });

  await test.step('Tickets shows the support-only wording', async () => {
    await page.getByRole('link', { name: 'Tickets' }).click();
    await expect(page.getByText('Support tickets')).toBeVisible();
    await expect(page.getByText('No tickets')).toBeVisible(); // an answered question is not a ticket
  });

  await test.step('Documents label where each document came from', async () => {
    await page.getByRole('link', { name: /^Documents/ }).click();
    const sources = page.getByRole('group', { name: 'Filter by source' });
    await expect(sources).toBeVisible();
    await expect(sources.getByRole('button', { name: /^All 3$/ })).toBeVisible();
    await page.getByRole('button', { name: /^Setup help/ }).click(); // the row itself, not its Edit/Delete buttons
    await expect(page.getByText('Added during signup')).toBeVisible();
  });

  await test.step('a transcript says which document answered, and the link opens it', async () => {
    await page.getByRole('link', { name: /^Conversations/ }).click();
    await page.getByRole('button', { name: /Support agent/ }).click();
    await page.getByRole('button', { name: new RegExp(`#${answer.sessionId.slice(0, 8)}`) }).click();
    await expect(page.getByText('Answered from').first()).toBeVisible();
    const link = page.getByRole('link', { name: /Setup help/ }).first();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/dashboard\/documents\?.*doc=/);
    // The document is expanded on arrival, its source details showing.
    await expect(page.getByText('Added during signup')).toBeVisible();
  });

  expect(errors).toEqual([]);
});
