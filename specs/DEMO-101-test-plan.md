# Test plan: DEMO-101

## Approach
**Scope**
- Cart badge count when adding a product from the product list (AC1)
- Cart line items: product, quantity and line price (AC2)
- Sales tax of 8.25% on the whole subtotal, rounded half-up to the cent, including half-cent boundaries (AC3)
- Total = subtotal + tax, shown with a $ sign and exactly 2 decimals (AC4)
- Removing a line updates the badge, subtotal, tax and total without a page reload (AC5)
- Checkout button disabled when the cart is empty, both at the start and after the last item is removed (AC6)
- Exploratory charters for the open questions in the requirement (adding the same product twice, quantity edits, thousands separators, what 'immediately' means, empty-state amounts, bypassing a disabled Checkout)

**Test levels**
- UI end-to-end (browser) for AC1, AC2, AC4, AC5 and AC6
- API/unit-level check of the tax calculation, if a cart/pricing endpoint or function is exposed (unknown: not observed). Use it to run the AC3 rounding table cheaply and repeat it in the UI
- Accessibility check of the disabled Checkout button (disabled or aria-disabled, can't be activated by keyboard)
- Exploratory testing for the ambiguous parts of AC1, AC2, AC4, AC5 and AC6

**Test data**
- Note: the app and its catalog were not observed during design. Every price below is a test fixture the team needs to seed, not a known catalog item
- A signed-in test shopper whose cart is reset to empty before each case
- P-1000 at $10.00: 10.00 x 0.0825 = 0.825 -> $0.83 with half-up (banker's rounding would give $0.82)
- P-0500a and P-0500b: two different products at $5.00 each, for the per-line vs whole-subtotal check
- P-5000 at $50.00: 50.00 x 0.0825 = 4.125 -> $4.13 with half-up (banker's rounding would give $4.12)
- P-1999a and P-1999b: two different products at $19.99 each (subtotal $39.98)
- P-0006 at $0.06, P-0007 at $0.07 and P-0001 at $0.01: small half-cent boundaries
- P-0462 at $4.62: the total lands on exactly $5.00, to check trailing zeros
- P-0010 at $0.10 and P-0020 at $0.20: floating-point drift check (0.1 + 0.2)
- P-100000 at $1,000.00: large-amount formatting (the thousands-separator format is unknown)

**Entry / exit criteria**
- Entry: the build is deployed to the test environment, story DEMO-101 is in Ready for QA, and the test shopper account and the price fixtures above exist
- Entry: product owner answers are recorded for the blocking questions where possible (badge counts lines or units, meaning of 'line price', tax per line or on the whole subtotal). If they are still open, the related checks run as exploratory charters
- Exit: all P1 cases pass and every AC1-AC6 is covered by at least one executed case
- Exit: no open defects of Critical or High severity on amounts (tax, total, rounding) or on reaching checkout with an empty cart
- Exit: the results of the exploratory charters, with the answers or findings for each ambiguity, are logged on the story

**Risks and mitigations**
- Half-up vs banker's rounding: TC4 uses subtotals of $10.00 and $50.00, where the two methods give different answers ($0.83 vs $0.82, $4.13 vs $4.12)
- Per-line vs whole-subtotal tax: TC5 uses two $5.00 lines. Per line gives 0.4125 -> 0.41 x 2 = $0.82; on the whole subtotal it gives $0.83. AC3 says the tax is on the subtotal, so $0.83 is expected. If the product owner rules otherwise, the expected value changes
- Floating-point drift: TC4 includes $0.10 + $0.20, and every case checks that the displayed total equals the displayed subtotal plus the displayed tax
- Formatting gaps (such as $5 or $5.0): TC6 uses a $4.62 subtotal so the total is exactly $5.00
- Partial or stale updates after a remove: TC7 checks the badge, subtotal, tax and total in the same step after each removal, without a reload
- Checkout disabled only visually: TC8 checks the disabled state and that a click or keyboard Enter does nothing. TC9 tries a direct checkout URL
- Ambiguous ACs (badge counts lines or units, line price, what 'immediately' means, thousands separators, empty-state amounts): handled by manual exploratory charters TC2 and TC9 instead of guessed automated assertions
- Unknown catalog: the fixture prices may not exist. Mitigation: seed them through an admin/API, or recalculate the expected values from real prices using the same formulas

**Out of scope**
- Multi-currency (out of scope per the story notes; prices are USD)
- Discounts, coupons, shipping and fees: not specified in the story, so not tested; logged as an open question
- Location-based tax rates and tax-exempt items: the story gives one flat 8.25% rate
- Guest (signed-out) cart behaviour, and keeping the cart across sessions or devices: not specified, so logged as open questions
- Performance thresholds for 'immediately' beyond 'no page reload': no number is given in the story
- The checkout flow after the Checkout button is clicked

## Test cases
| ID | Xray | Title | Technique | Priority | Covers | Automate |
|---|---|---|---|---|---|---|
| TC1 | DEMO-T10 | Adding different products from the product list raises the badge by 1 each time | positive | P1 | AC1 | yes |
| TC2 | DEMO-T11 | Charter: badge and line behaviour when the same product is added more than once or quantity changes | exploratory-charter | P2 | AC1, AC2 | no |
| TC3 | DEMO-T12 | Cart lists each product with its quantity and line price | positive | P1 | AC2 | yes |
| TC4 | DEMO-T13 | Tax is rounded half-up at half-cent boundaries and the total equals subtotal plus tax | boundary | P1 | AC3, AC4 | yes |
| TC5 | DEMO-T14 | Tax is calculated on the whole subtotal, not per line | equivalence | P1 | AC3 | yes |
| TC6 | DEMO-T15 | Total always shows a $ sign and exactly 2 decimals | boundary | P2 | AC4 | yes |
| TC7 | DEMO-T16 | Removing products updates the badge and all amounts without a reload (2 items -> 1 item -> empty) | state-transition | P1 | AC5, AC6 | yes |
| TC8 | DEMO-T17 | Checkout is disabled and can't be activated when the cart is empty | negative | P1 | AC6 | yes |
| TC9 | DEMO-T18 | Charter: empty-state amounts, 'immediately', bypassing a disabled Checkout and multi-tab sync | exploratory-charter | P2 | AC4, AC5, AC6 | no |

### TC1 (DEMO-T10) Adding different products from the product list raises the badge by 1 each time
_Preconditions:_ Shopper is signed in with an empty cart and is on the product list.

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Note the cart badge value | Empty cart | Badge shows 0, or is hidden. Record which one, because the story doesn't specify the empty badge |
| 2 | Click Add to cart on product P-1000 in the product list | P-1000 ($10.00) | Badge shows 1 |
| 3 | Click Add to cart on another product, P-0500a | P-0500a ($5.00) | Badge shows 2 |
| 4 | Reload the page |  | Badge still shows 2 |

### TC2 (DEMO-T11) Charter: badge and line behaviour when the same product is added more than once or quantity changes
_Preconditions:_ Shopper is signed in with an empty cart. Time box: 30 minutes.

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Add P-1000 from the product list twice, then double-click Add to cart quickly | P-1000 ($10.00) | Record whether the badge counts lines (1) or units (2 or 3), whether the double-click adds 1 or 2, and the cart quantity. Compare with the product owner's answer to the AC1 question |
| 2 | Open the cart with P-1000 at quantity 2 |  | Record whether the line price shows $10.00 (unit price) or $20.00 (10.00 x 2). Raise the AC2 question if it is unclear |
| 3 | If a quantity control exists, try 0, -1, 1.5, a very large value and letters | 0, -1, 1.5, 9999, abc | Record the minimum and maximum enforced and the error messages. Log a defect if a negative or non-integer quantity is accepted |
| 4 | Add from the product detail page, if one exists |  | Record whether the badge rises the same way as from the product list |

### TC3 (DEMO-T12) Cart lists each product with its quantity and line price
_Preconditions:_ Shopper is signed in. Cart contains P-1999a and P-0500a, each added once from the product list.

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Open the cart |  | Exactly 2 lines are shown |
| 2 | Check the P-1999a line | P-1999a ($19.99), qty 1 | Shows the product name, quantity 1 and line price $19.99 |
| 3 | Check the P-0500a line | P-0500a ($5.00), qty 1 | Shows the product name, quantity 1 and line price $5.00 (not $5 or $5.0) |
| 4 | Check the subtotal | 19.99 + 5.00 = 24.99 | Subtotal shows 24.99 |

### TC4 (DEMO-T13) Tax is rounded half-up at half-cent boundaries and the total equals subtotal plus tax
_Preconditions:_ Shopper is signed in. For each row, reset the cart and add only the listed products from the product list.

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Cart with P-1000 | 10.00 x 0.0825 = 0.825 -> 0.83 (banker's rounding would give 0.82) | Subtotal 10.00, tax 0.83, total shows $10.83 |
| 2 | Cart with P-5000 | 50.00 x 0.0825 = 4.125 -> 4.13 (banker's rounding would give 4.12) | Subtotal 50.00, tax 4.13, total shows $54.13 |
| 3 | Cart with P-0006 | 0.06 x 0.0825 = 0.00495 -> 0.00 | Subtotal 0.06, tax 0.00, total shows $0.06 |
| 4 | Cart with P-0007 | 0.07 x 0.0825 = 0.005775 -> 0.01 | Subtotal 0.07, tax 0.01, total shows $0.08 |
| 5 | Cart with P-0001 | 0.01 x 0.0825 = 0.000825 -> 0.00 | Subtotal 0.01, tax 0.00, total shows $0.01 |
| 6 | Cart with P-1999a and P-1999b | 39.98 x 0.0825 = 3.29835 -> 3.30 | Subtotal 39.98, tax 3.30, total shows $43.28 |
| 7 | Cart with P-0010 and P-0020 | 0.10 + 0.20 = 0.30; 0.30 x 0.0825 = 0.02475 -> 0.02 | Subtotal shows 0.30 (not 0.30000000000000004), tax 0.02, total shows $0.32 |

### TC5 (DEMO-T14) Tax is calculated on the whole subtotal, not per line
_Preconditions:_ Shopper is signed in with an empty cart. Note: the requirement lists this as an open question; the expected value follows the AC3 text ('8.25% of the subtotal').

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Add P-0500a and P-0500b from the product list, then open the cart | Subtotal 5.00 + 5.00 = 10.00 | Subtotal shows 10.00 |
| 2 | Read the tax | Whole subtotal: 10.00 x 0.0825 = 0.825 -> 0.83. Per line: 5.00 x 0.0825 = 0.4125 -> 0.41 x 2 = 0.82 | Tax shows 0.83. A value of 0.82 means tax is being rounded per line, which is a defect against AC3 as written |
| 3 | Read the total | 10.00 + 0.83 = 10.83 | Total shows $10.83 |

### TC6 (DEMO-T15) Total always shows a $ sign and exactly 2 decimals
_Preconditions:_ Shopper is signed in with an empty cart.

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Add P-0462 and open the cart | 4.62 x 0.0825 = 0.38115 -> 0.38; 4.62 + 0.38 = 5.00 | Total shows exactly $5.00 (not $5, $5.0 or 5.00) |
| 2 | Reset the cart, add P-1000 and read the total | 10.00 + 0.83 = 10.83 | Total text exactly matches the pattern ^\$\d{1,3}(,?\d{3})*\.\d{2}$ and shows $10.83 |
| 3 | Reset the cart, add P-100000 and read the total | 1000.00 x 0.0825 = 82.50; 1000.00 + 82.50 = 1082.50 | Total amount is 1082.50 with a $ sign and 2 decimals. Record whether it shows $1,082.50 or $1082.50, because the separator format is an open AC4 question. Don't fail on the separator alone |

### TC7 (DEMO-T16) Removing products updates the badge and all amounts without a reload (2 items -> 1 item -> empty)
_Preconditions:_ Shopper is signed in. Cart contains P-1000 and P-0500a, each added once. The cart page is open. 'Immediately' is read as 'without a page reload'; no time limit is given in the story.

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Check the starting state | Subtotal 10.00 + 5.00 = 15.00; tax 15.00 x 0.0825 = 1.2375 -> 1.24; total 16.24 | Badge 2, subtotal 15.00, tax 1.24, total $16.24, Checkout enabled (enabled state is assumed; AC6 only covers the empty case) |
| 2 | Remove the P-0500a line | Subtotal 10.00; tax 0.825 -> 0.83; total 10.83 | With no page reload (no navigation event, same document), the badge shows 1, subtotal 10.00, tax 0.83 and total $10.83. All four update together |
| 3 | Remove the P-1000 line | Cart now empty | With no page reload, the badge shows 0 or is hidden (as in TC1), there are no product lines, and the Checkout button is disabled |
| 4 | Reload the page |  | The cart is still empty, the badge is unchanged and Checkout is still disabled (removals were saved) |

### TC8 (DEMO-T17) Checkout is disabled and can't be activated when the cart is empty
_Preconditions:_ Shopper is signed in with a cart that has been empty since login. The cart page is open.

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Inspect the Checkout button |  | The button has the disabled attribute or aria-disabled="true" |
| 2 | Click the Checkout button |  | The URL doesn't change, no checkout page or step opens and no checkout request is sent (check the network log) |
| 3 | Tab to the Checkout button and press Enter and then Space |  | Either the button can't take focus, or pressing the keys does nothing. The URL doesn't change |
| 4 | Add P-1000 from the product list and go back to the cart |  | The Checkout button is enabled. This is assumed; it is not stated in AC6, so confirm with the product owner if it fails |

### TC9 (DEMO-T18) Charter: empty-state amounts, 'immediately', bypassing a disabled Checkout and multi-tab sync
_Preconditions:_ Shopper is signed in. Time box: 45 minutes. Browser dev tools are open (network and performance).

| # | Action | Data | Expected |
|---|---|---|---|
| 1 | Look at the cart when it is empty, both from the start and after removing the last item |  | Record whether the subtotal, tax and total show $0.00, are hidden, or an empty-state message appears, and whether both routes look the same. This answers the open AC6 question |
| 2 | Remove a line and measure the time from the click until the badge and amounts update, on normal and slowed (throttled) networks | Normal and Slow 3G | Record the timings and any time when the amounts are out of sync, such as the badge updating before the total. Give the timings to the product owner so they can set a limit for AC5 |
| 3 | With the cart empty, open the checkout URL directly and replay the checkout API call | Checkout URL and request taken from a non-empty cart session | Record the result. Log a defect if checkout goes ahead with an empty cart |
| 4 | Open the cart in two tabs, remove an item in tab A, then refresh tab B and try checkout |  | Record whether tab B shows stale amounts or a stale badge, and whether checkout uses the up-to-date cart |
| 5 | Check how the subtotal and tax lines are formatted |  | Record whether they use a $ sign and 2 decimals like the total. The story only states this format for the total |
