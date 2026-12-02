// Hand-written smoke suite. It proves the planted bugs are detectable, independent of any agent output.
import { test, expect } from '@playwright/test';
import { login } from '../support/auth';

test.describe('smoke @smoke', () => {
  test('cart total includes correctly rounded 8.25% tax', async ({ page }) => {
    await login(page);
    await page.getByRole('button', { name: 'Add Backpack to cart' }).click();
    await page.getByRole('button', { name: 'Add Bike Light to cart' }).click();
    await page.getByRole('button', { name: /^Cart \(\d+\)$/ }).click();
    // 39.98 * 0.0825 = 3.29835 -> $3.30
    await expect(page.getByTestId('subtotal')).toHaveText('$39.98');
    await expect(page.getByTestId('tax')).toHaveText('$3.30');
    await expect(page.getByTestId('total')).toHaveText('$43.28');
  });

  test('checkout rejects a non-numeric ZIP', async ({ page }) => {
    await login(page);
    await page.getByRole('button', { name: 'Add Backpack to cart' }).click();
    await page.getByRole('button', { name: /^Cart \(\d+\)$/ }).click();
    await page.getByRole('button', { name: 'Checkout', exact: true }).click();
    await page.getByLabel('First name').fill('Ada');
    await page.getByLabel('Last name').fill('Lovelace');
    await page.getByLabel('ZIP code').fill('ABCDE');
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByRole('alert')).toHaveText('ZIP code must be 5 digits');
  });

  test('locked user cannot sign in', async ({ page }) => {
    await login(page, 'locked_user');
    await expect(page.getByRole('alert')).toHaveText('This account is locked');
  });
});
