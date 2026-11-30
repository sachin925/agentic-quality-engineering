import { test, expect } from '@playwright/test';
test.only('focused and untagged', async ({ page }) => {
  await page.goto('http://localhost:3000/');
  await page.locator('#cart-link > span').click();
  await page.waitForTimeout(2000);
});
test('slow but tagged @DEMO-T99', async ({ page }) => {
  await expect(page.getByTestId('total')).toHaveText('$1.00', { timeout: 30_000 });
});
test.skip('later @DEMO-T98', async () => { expect(1).toBe(1); });
