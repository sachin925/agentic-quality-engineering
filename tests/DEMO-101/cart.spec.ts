// DEMO-101 cart badge, cart lines, tax/total and checkout-enabled rules.
//
// TEST DATA NOTE: the test cases reference fixture products (P-1000, P-0500a, P-1999a, ...)
// that do not exist in the app. The catalog is hard-coded in app/public/app.js:
//   Backpack $29.99, Bike Light $9.99, Bolt T-Shirt $15.99, Fleece Jacket $49.99.
// Each test below uses real catalog products chosen to keep the test-case intent, and the
// expected values are recomputed from those prices (computation shown next to each assertion).
import { test, expect, type Page } from '@playwright/test';
import { login } from '../support/auth';

const badge = (page: Page) => page.getByTestId('cart-count');
const cartButton = (page: Page) => page.getByRole('button', { name: /^Cart \(\d+\)$/ });
// The cart's checkout button (#checkout-btn) is now labelled "Continue to payment" (it was "Checkout").
// AC6 does not fix the label; the checkout view it opens is still headed "Checkout".
const checkoutButton = (page: Page) => page.getByRole('button', { name: 'Continue to payment', exact: true });
const cartLines = (page: Page) => page.getByRole('list', { name: 'Cart items' }).getByRole('listitem');

async function addToCart(page: Page, productName: string) {
  await page.getByRole('button', { name: `Add ${productName} to cart` }).click();
}

async function openCart(page: Page) {
  await cartButton(page).click();
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();
}

/** "Reset the cart": the cart lives in page memory, so a fresh sign-in starts with an empty cart. */
async function freshSession(page: Page) {
  await login(page);
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();
  await expect(badge(page)).toHaveText('0');
}

async function expectAmounts(page: Page, subtotal: string, tax: string, total: string) {
  await expect(page.getByTestId('subtotal')).toHaveText(subtotal);
  await expect(page.getByTestId('tax')).toHaveText(tax);
  await expect(page.getByTestId('total')).toHaveText(total);
}

test('adding different products from the product list raises the badge by 1 each time @DEMO-T10', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();

  // Step 1: empty-cart badge. Observed behaviour: the badge is visible and shows "0" (not hidden).
  await expect(badge(page)).toBeVisible();
  await expect(badge(page)).toHaveText('0');
  test.info().annotations.push({ type: 'empty-badge', description: 'Badge is visible and shows 0 for an empty cart' });

  // Step 2: first product (substitute for P-1000).
  await addToCart(page, 'Backpack');
  await expect(badge(page)).toHaveText('1');

  // Step 3: a different product (substitute for P-0500a).
  await addToCart(page, 'Bike Light');
  await expect(badge(page)).toHaveText('2');

  // Step 4 (reload, badge still 2) is NOT automated: persistence is not in AC1 and is an open
  // question in the story. The app keeps the cart in an in-memory Map (app/public/app.js), so a
  // reload returns to the Sign in form with an empty cart. Reported for product-owner follow-up.
});

test('cart lists each product with its quantity and line price @DEMO-T12', async ({ page }) => {
  await freshSession(page);
  // Substitutes: Backpack ($29.99) for P-1999a, Bike Light ($9.99) for P-0500a.
  await addToCart(page, 'Backpack');
  await addToCart(page, 'Bike Light');
  await openCart(page);

  // Step 1: exactly 2 lines.
  await expect(cartLines(page)).toHaveCount(2);

  // Steps 2-3: each line shows "<name> × <qty>", the line price with 2 decimals, then the Remove button.
  await expect(page.getByTestId('cart-item-backpack')).toHaveText('Backpack × 1$29.99Remove');
  await expect(page.getByTestId('cart-item-bike-light')).toHaveText('Bike Light × 1$9.99Remove');

  // Step 4: subtotal 29.99 + 9.99 = 39.98.
  await expect(page.getByTestId('subtotal')).toHaveText('$39.98');
});

test('tax is rounded half-up and the total equals subtotal plus tax @DEMO-T13', async ({ page }) => {
  // Each row is a step, so a failure names the row that broke.
  await test.step('39.98 -> tax 3.29835 rounds to 3.30 (truncation would give 3.29)', async () => {
    await freshSession(page);
    // Row 6 of the test case (P-1999a + P-1999b = 39.98). Backpack 29.99 + Bike Light 9.99 gives the same subtotal 39.98.
    // 39.98 x 0.0825 = 3.29835 -> 3.30 (truncation would give 3.29); total 39.98 + 3.30 = 43.28.
    await addToCart(page, 'Backpack');
    await addToCart(page, 'Bike Light');
    await openCart(page);
    await expectAmounts(page, '$39.98', '$3.30', '$43.28');
  });

  await test.step('15.99 -> tax 1.319175 rounds to 1.32', async () => {
    // Extra row from real prices: Bolt T-Shirt only. 15.99 x 0.0825 = 1.319175 -> 1.32 (truncation would give 1.31);
    // total 15.99 + 1.32 = 17.31.
    await freshSession(page);
    await addToCart(page, 'Bolt T-Shirt');
    await openCart(page);
    await expectAmounts(page, '$15.99', '$1.32', '$17.31');
  });

  await test.step('55.97 summed in floats -> tax 4.617525 rounds to 4.62', async () => {
    // Extra row for floating-point drift (row 7 intent): three lines summed in JS floats.
    // 29.99 + 9.99 + 15.99 = 55.97; 55.97 x 0.0825 = 4.617525 -> 4.62; total 55.97 + 4.62 = 60.59.
    await freshSession(page);
    for (const name of ['Backpack', 'Bike Light', 'Bolt T-Shirt']) await addToCart(page, name);
    await openCart(page);
    await expectAmounts(page, '$55.97', '$4.62', '$60.59');
  });

  await test.step('exact half cent: 16648.5 cents must round UP to $166.49', async () => {
    // The rows above only tell rounding from truncation: none of them lands on an exact half cent, so a
    // banker's-rounding (half-even) bug would still pass (code review, docs/evidence-code-review-DEMO-101.md).
    // With this catalogue (every price is 1 cent below a multiple of $4), an exact half cent needs a subtotal of
    // 200 cents mod 400, which takes at least 200 units, and single-product carts land on an odd last cent,
    // where half-up and half-even agree. 1 Backpack + 199 Bike Light: 2999 + 199 x 999 = 201800 cents = $2018.00;
    // tax = 201800 x 0.0825 = 16648.5 cents (exact). Half-up -> $166.49. Half-even and truncation -> $166.48.
    // Total 2018.00 + 166.49 = 2184.49.
    await freshSession(page);
    await addToCart(page, 'Backpack');
    await addToCart(page, 'Bike Light'); // one real click: the button is visible and enabled
    // The other 198 skip Playwright's per-click actionability checks, so this stays well inside the
    // default test timeout (real clicks took ~10 s of the 15 s budget).
    const addBikeLight = page.getByRole('button', { name: 'Add Bike Light to cart' });
    for (let i = 0; i < 198; i++) await addBikeLight.dispatchEvent('click');
    await expect(badge(page)).toHaveText('200');
    await openCart(page);
    await expectAmounts(page, '$2018.00', '$166.49', '$2184.49');
  });
});

test('tax is calculated on the whole subtotal, not per line @DEMO-T14', async ({ page }) => {
  await freshSession(page);
  // Substitute for P-0500a + P-0500b: Backpack 29.99 + Fleece Jacket 49.99 = 79.98.
  // Whole subtotal: 79.98 x 0.0825 = 6.59835 -> 6.60.
  // Per line: 29.99 x 0.0825 = 2.474175 -> 2.47; 49.99 x 0.0825 = 4.124175 -> 4.12; 2.47 + 4.12 = 6.59 (defect against AC3).
  // Total: 79.98 + 6.60 = 86.58.
  await addToCart(page, 'Backpack');
  await addToCart(page, 'Fleece Jacket');
  await openCart(page);
  await expect(page.getByTestId('subtotal')).toHaveText('$79.98');
  await expect(page.getByTestId('tax')).toHaveText('$6.60');
  await expect(page.getByTestId('total')).toHaveText('$86.58');
});

test('total always shows a $ sign and exactly 2 decimals @DEMO-T15', async ({ page }) => {
  const totalPattern = /^\$\d{1,3}(,?\d{3})*\.\d{2}$/;

  // Step 1 (substitute for P-0462, whose total is $5.00): all four products, so the total ends in a zero.
  // 29.99 + 9.99 + 15.99 + 49.99 = 105.96; 105.96 x 0.0825 = 8.7417 -> 8.74; total 114.70 (not $114.7).
  await freshSession(page);
  for (const name of ['Backpack', 'Bike Light', 'Bolt T-Shirt', 'Fleece Jacket']) await addToCart(page, name);
  await openCart(page);
  await expect(page.getByTestId('total')).toHaveText('$114.70');

  // Step 2 (substitute for P-1000): reset, Bike Light only. 9.99 x 0.0825 = 0.824175 -> 0.82; total 10.81.
  await freshSession(page);
  await addToCart(page, 'Bike Light');
  await openCart(page);
  await expect(page.getByTestId('total')).toHaveText('$10.81');
  await expect(page.getByTestId('total')).toHaveText(totalPattern);

  // Step 3 (substitute for P-100000): reset, Fleece Jacket x 20 to get a total over 1000.
  // 49.99 x 20 = 999.80; 999.80 x 0.0825 = 82.4835 -> 82.48; total 1082.28.
  // The thousands separator is an open AC4 question, so accept either $1,082.28 or $1082.28 and record which one.
  await freshSession(page);
  for (let i = 0; i < 20; i++) await addToCart(page, 'Fleece Jacket');
  await expect(badge(page)).toHaveText('20');
  await openCart(page);
  await expect(page.getByTestId('subtotal')).toHaveText('$999.80');
  await expect(page.getByTestId('total')).toHaveText(/^\$1,?082\.28$/);
  await expect(page.getByTestId('total')).toHaveText(totalPattern);
  const shown = await page.getByTestId('total').textContent();
  test.info().annotations.push({ type: 'thousands-separator', description: `Total over 1000 is shown as ${shown}` });
});

test('removing products updates the badge and all amounts without a reload @DEMO-T16', async ({ page }) => {
  await freshSession(page);
  // Substitutes: Backpack ($29.99) for P-1000, Bike Light ($9.99) for P-0500a.
  await addToCart(page, 'Backpack');
  await addToCart(page, 'Bike Light');
  await openCart(page);

  // Detect any reload or navigation: a window marker must survive, and the main frame must not navigate.
  let navigations = 0;
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations++; });
  await page.evaluate(() => { (window as unknown as { __demo101Marker: string }).__demo101Marker = 'same-document'; });
  const marker = () => page.evaluate(() => (window as unknown as { __demo101Marker?: string }).__demo101Marker);

  // Step 1: starting state. 29.99 + 9.99 = 39.98; 39.98 x 0.0825 = 3.29835 -> 3.30; total 43.28.
  await expect(badge(page)).toHaveText('2');
  await expectAmounts(page, '$39.98', '$3.30', '$43.28');
  await expect(checkoutButton(page)).toBeEnabled();

  // Step 2: remove Bike Light. 29.99; 29.99 x 0.0825 = 2.474175 -> 2.47; total 32.46.
  await page.getByRole('button', { name: 'Remove Bike Light' }).click();
  await expect(badge(page)).toHaveText('1');
  await expectAmounts(page, '$29.99', '$2.47', '$32.46');
  await expect(cartLines(page)).toHaveCount(1);
  expect(await marker()).toBe('same-document');
  expect(navigations).toBe(0);

  // Step 3: remove Backpack. The cart is empty and Checkout is disabled.
  await page.getByRole('button', { name: 'Remove Backpack' }).click();
  await expect(badge(page)).toHaveText('0');
  await expect(cartLines(page)).toHaveCount(0);
  // AC5: the amounts update too, not only the badge (the old totals $29.99 / $2.47 / $32.46 must not stay on screen).
  await expectAmounts(page, '$0.00', '$0.00', '$0.00');
  await expect(checkoutButton(page)).toBeDisabled();
  expect(await marker()).toBe('same-document');
  expect(navigations).toBe(0);

  // Step 4 (reload, "removals were saved") is NOT automated: persistence is not in AC5/AC6. The app keeps
  // the cart in memory only, so a reload signs the shopper out and any cart is empty after signing in
  // again. That would pass whether or not removals were saved, so it would prove nothing.
});

test('checkout is disabled and cannot be activated when the cart is empty @DEMO-T17', async ({ page }) => {
  await freshSession(page);
  await openCart(page);
  const startUrl = page.url();

  const checkoutRequests: string[] = [];
  page.on('request', (req) => { if (/checkout|order/i.test(req.url())) checkoutRequests.push(req.url()); });

  // Step 1: the button is disabled (native disabled attribute or aria-disabled="true").
  await expect(checkoutButton(page)).toBeDisabled();

  // Step 2: clicking does nothing. force: true dispatches the click even though the element is disabled.
  await checkoutButton(page).click({ force: true });
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeHidden();
  expect(page.url()).toBe(startUrl);
  expect(checkoutRequests).toEqual([]);

  // Step 3: keyboard. A natively disabled button cannot take focus, so keyboard users cannot reach it.
  // (The earlier version tabbed from "Continue shopping", which passed whatever the DOM order was.)
  await checkoutButton(page).focus();
  await expect(checkoutButton(page)).not.toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeHidden();
  expect(page.url()).toBe(startUrl);
  expect(checkoutRequests).toEqual([]);

  // Step 4 (assumed, not stated in AC6): add a product (Bike Light, substitute for P-1000) and Checkout becomes enabled.
  await page.getByRole('button', { name: 'Continue shopping' }).click();
  await addToCart(page, 'Bike Light');
  await openCart(page);
  await expect(checkoutButton(page)).toBeEnabled();
});
