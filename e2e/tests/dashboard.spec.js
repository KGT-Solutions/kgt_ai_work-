// @ts-check
const { test, expect } = require('@playwright/test');
const { countEmails } = require('../support/mailpit');
const { registerCompany, uniqueEmail } = require('../support/api');
const { signIn } = require('../support/ui');

// Scenario 3 — the company admin's dashboard: sign in, configure which bots
// are deployed (the knowledge split), test both bots side by side, and check
// that a test chat (even one that leaves an email) creates no lead or email.
// Plus: KGT staff sign in to the staff console and see the company.

test('admin configures bots and tests them side by side; a test chat leaves no trace', async ({ page }) => {
  const company = await registerCompany({ label: 'dash' });
  const prospect = uniqueEmail('prospect');

  await test.step('sign in', async () => {
    await signIn(page, company);
  });

  await test.step('knowledge split: switch to Support only and back to Both', async () => {
    const group = page.getByRole('radiogroup', { name: 'Deployed bots' });
    await group.getByRole('radio', { name: 'Support only' }).click();
    await expect(group.getByRole('radio', { name: 'Support only' })).toHaveAttribute('aria-checked', 'true');
    await page.reload();
    await expect(page.getByRole('radiogroup', { name: 'Deployed bots' }).getByRole('radio', { name: 'Support only' }))
      .toHaveAttribute('aria-checked', 'true'); // saved, not just local state
    await page.getByRole('radiogroup', { name: 'Deployed bots' }).getByRole('radio', { name: 'Both' }).click();
    await expect(page.getByRole('radiogroup', { name: 'Deployed bots' }).getByRole('radio', { name: 'Both' }))
      .toHaveAttribute('aria-checked', 'true');
  });

  await test.step('see which knowledge each bot answers from', async () => {
    await page.getByRole('link', { name: 'Test bots' }).click();
    await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Knowledge split' }).click();
    await expect(page.getByText(/Pricing|About Northwind|Setup help/).first()).toBeVisible();
    await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Compare answers' }).click();
  });

  await test.step('ask both bots the same question, side by side', async () => {
    // Regression: after Support only → Both, the tester must default to sending to both bots.
    await expect(page.getByRole('radiogroup', { name: 'Send to' }).getByRole('radio', { name: 'Both' })).toHaveAttribute('aria-checked', 'true');
    await page.getByLabel('Message').fill('What plans do you offer?');
    await page.getByRole('button', { name: 'Send' }).click();
    const support = page.getByLabel('Support Bot conversation');
    const sales = page.getByLabel('Sales Bot conversation');
    await expect(support.getByText('What plans do you offer?')).toBeVisible();
    await expect(sales.getByText('What plans do you offer?')).toBeVisible();
    await expect(sales.getByLabel('Thinking')).toHaveCount(0, { timeout: 30_000 });
    await expect(support.getByLabel('Thinking')).toHaveCount(0, { timeout: 30_000 });
    await expect(sales.getByText(/Northwind thermostats learn your schedule/)).toBeVisible();
  });

  await test.step('the sales bot asks for an email in a test chat, as it would on the website', async () => {
    await page.getByRole('radiogroup', { name: 'Send to' }).getByRole('radio', { name: 'Sales' }).click();
    const sales = page.getByLabel('Sales Bot conversation');
    await page.getByLabel('Message').fill('Can I book a demo?');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(sales.getByText(/email/i).last()).toBeVisible({ timeout: 30_000 }); // the bot asks where to reach them
    await page.getByLabel('Message').fill(prospect);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(sales.getByText(new RegExp(prospect.replace(/\./g, '\\.'))).last()).toBeVisible();
    await expect(sales.getByLabel('Thinking')).toHaveCount(0, { timeout: 30_000 });
  });

  // A dashboard test chat leaves no trace (services/tenantChat.js, sandbox): no
  // lead, no emails to the address typed in. Real visitor leads are covered
  // through the widget API in leadsAndSummaries.spec.js.
  await test.step('a test chat creates no lead and emails no one', async () => {
    await page.waitForTimeout(3_000); // lead emails are sent in the background: give one time to (not) arrive
    expect(await countEmails(prospect, /Thanks for reaching out/)).toBe(0);
    await page.getByRole('link', { name: /Leads & Summaries/ }).click();
    await expect(page.getByText('No leads yet')).toBeVisible();
    await expect(page.getByText(prospect)).toHaveCount(0);
  });
});

test('KGT staff sign in to the staff console and see the company', async ({ page }) => {
  const company = await registerCompany({ label: 'staffview' });
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(process.env.E2E_STAFF_EMAIL || 'staff@e2e.test');
  await page.locator('input[type="password"]').fill(process.env.E2E_STAFF_PASSWORD || 'E2E-Staff-Password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/admin(?!\/login)/);
  await expect(page.getByText('Northwind staffview').first()).toBeVisible();
  void company;
});
