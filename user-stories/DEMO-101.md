# DEMO-101: Shopper sees a correct cart total including sales tax

> Source: Jira (mock fixture fixtures/jira/DEMO-101.json). Analysed by the `story-analyst` agent.

## Need
A signed-in shopper wants the cart to show the subtotal, sales tax and total, so they know exactly what they will pay before checkout. Adding a product from the product list increases the cart badge count. The cart lists each product with its quantity and line price. Sales tax is 8.25% of the subtotal, rounded half-up to the nearest cent. The total is subtotal plus tax, shown in USD with a $ sign and 2 decimals. Removing a product updates the badge and all amounts immediately. The Checkout button is disabled when the cart is empty. (Story status at time of analysis: Ready for QA; labels: cart, checkout.)

## Acceptance criteria
- **AC1** Adding a product from the product list increases the cart badge count by 1.
- **AC2** The cart lists each product with its quantity and line price.
- **AC3** Sales tax is 8.25% of the subtotal, rounded half-up to the nearest cent.
- **AC4** Total = subtotal + tax, shown with a $ sign and 2 decimals.
- **AC5** Removing a product updates the badge, subtotal, tax and total immediately.
- **AC6** The Checkout button is disabled when the cart is empty.

## Questions for the product owner
- [ ] AC1: If you add a product that is already in the cart, does the badge count products (line items) or units? For example, if the same product is added twice, is the badge 1 or 2?
- [ ] AC1: Does the badge go up by 1 only when adding from the product list, or also when adding from other places (product detail page, a quantity stepper in the cart)? Only the product list is mentioned.
- [ ] AC2: Is 'line price' the unit price or unit price × quantity? Can the shopper change the quantity in the cart, and if so, what are the minimum and maximum?
- [ ] AC3: Is the 8.25% tax worked out once on the whole subtotal (as written) or per line and then added up? These can differ by a cent.
- [ ] AC3: Is the rate the same for every product and every shipping address, or do tax-exempt items or location-based rates exist? The story gives one flat rate.
- [ ] AC3/AC4: Should the subtotal and tax also use a $ sign and 2 decimals? AC4 only states this format for the total.
- [ ] AC4: What thousands separator format is expected for large totals (e.g. $1,234.56 vs $1234.56)?
- [ ] AC5: 'Immediately' can't be tested as written. Does it mean no page reload is needed, or is there a maximum time (e.g. under X ms)?
- [ ] AC5: Does 'removing a product' mean removing the whole line, or also lowering its quantity? If the quantity is lowered, does the badge go down by 1 or by the quantity removed?
- [ ] AC6: When the cart is not empty, should the Checkout button be enabled? The story only covers the empty case.
- [ ] AC6: What should the cart show when it is empty: a subtotal/tax/total of $0.00, hidden amounts, or an empty-state message?
- [ ] User story: what happens for shoppers who are not signed in? Can guests add to cart, see the badge, or see tax?
- [ ] Does the cart need to stay saved across sessions, devices or after logout and login? The story doesn't say.
- [ ] Discounts, coupons, shipping and fees aren't mentioned. Are they excluded from the subtotal, the taxable base and the total?

## Risks to probe
- Rounding: half-up vs banker's rounding at exact half-cent values. For example, a subtotal of $10.00 gives a tax of $0.825, which should be $0.83; a subtotal of $0.06 gives $0.00495, which should be $0.00. Also check tiny subtotals ($0.01) and very large subtotals.
- Floating-point errors in tax and total calculations (e.g. 0.1+0.2 style drift). Check whether the total is exactly subtotal + displayed tax, with no off-by-a-cent mismatch.
- Rounding per line vs on the whole subtotal giving different results across many lines.
- Formatting: always 2 decimals (e.g. $5.00, not $5 or $5.0), a $ sign, negative or zero amounts, large amounts and thousands separators.
- Empty state: the Checkout button is disabled when the cart starts empty, and also after the last item is removed. The amounts reset correctly.
- Badge count accuracy: adding the same product twice, adding quickly by double-clicking, and keeping the badge in sync between the product list and the cart.
- Concurrency: the same cart open in several tabs or devices, removing items while an add request is still in flight, and stale totals.
- State after remove: the badge, subtotal, tax and total all update together without a reload, with no partial updates.
- Quantity limits: zero, negative, non-integer or very large quantities, if they can be edited.
- Permissions/session: cart behaviour when the session expires or the user is signed out, and whether one user's cart can leak to another.
- The Checkout button being disabled only visually but still working by keyboard, a direct URL or an API call when the cart is empty.
- Price changes while an item is in the cart, and whether the line price and subtotal reflect the current price.

## Out of scope
- Multi-currency (explicitly out of scope per story notes; prices are in USD).
