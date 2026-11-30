import type { Page } from '@playwright/test';

/** Shared helper every seed/generated test uses to sign in. */
export async function login(page: Page, user = 'standard_user', password = 'secret') {
  await page.goto('/');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
