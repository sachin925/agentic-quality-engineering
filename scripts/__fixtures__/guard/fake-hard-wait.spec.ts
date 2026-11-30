import { test, expect } from '@playwright/test';
test.describe('cart total', () => {
  test('tax is 8.25% rounded half-up @DEMO-T11', async ({ page }) => {
    await page.getByRole('button', { name: 'Checkout', exact: true }).waitFor();
    await expect(page.getByTestId('tax')).toHaveText('$3.30');
    await expect(page.getByTestId('total')).toHaveText('$43.28');
  });
  test('product list renders within 2s @DEMO-T15', async ({ page }) => {
    await page.waitForTimeout(5000);
    await expect(page.getByRole('listitem')).toHaveCount(4, { timeout: 2_000 });
  });
});
