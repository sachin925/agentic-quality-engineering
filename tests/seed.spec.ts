// Seed test: the hand-written starting point the agents build from.
// It shows the conventions every generated test must follow:
//  - role/label/test-id locators only (no CSS chains)
//  - one Xray key per test in the title tag, e.g. @DEMO-T1
//  - exact assertions on business values (prices, totals, messages)
import { test, expect } from '@playwright/test';
import { login } from './support/auth';

test('seed: standard user can sign in and sees products @seed', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();
  // The 2 s limit is DEMO-103 AC1 ("all 4 products within 2 seconds"), so it is a requirement, not a tuning choice.
  await expect(page.getByRole('list', { name: 'Products' }).getByRole('listitem')).toHaveCount(4, { timeout: 2_000 });
});
