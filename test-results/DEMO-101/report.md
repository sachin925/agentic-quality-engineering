# Test report: DEMO-101

Generated 2026-11-30T14:39:03.077Z · app variant under test: `BUG=all` · Xray execution **DEMO-EX1**

## Summary
**Recommendation: do not ship** · release risk **high**: The defect is in money: every cart whose tax lands on a fraction of a cent can show too little tax and a wrong total (seen live and in the DEMO-T13/T14 logs). That directly breaks AC3/AC4 and the story's goal that shoppers know 'exactly what they will pay'. AC5 removal behaviour is still unverified because DEMO-T16 failed on the tax amounts before any removal. The test plan's SKU-based cases (TC1, TC3–TC6) could not run as written against the hard-coded 4-product catalogue, so rounding edge cases (e.g. $10.00 → $0.83, tiny and very large subtotals) were not covered.

DEMO-101 does not meet its acceptance criteria for tax and total. In the live app and in the failure logs of DEMO-T13 and DEMO-T14, sales tax is cut off to the cent instead of rounded half-up. A $39.98 subtotal showed $3.29 tax and a $43.27 total instead of $3.30 and $43.28, and a $79.98 subtotal showed $6.59 tax instead of $6.60. This breaks AC3 and AC4. DEMO-T16 (AC5, removal) also failed, but its defect record only shows the wrong amounts before anything is removed, so whether removal itself updates the cart correctly is still unknown. The three defect records look like one root cause. Badge increment (AC1, DEMO-T10), line listing (AC2, DEMO-T12) and total formatting (AC4 format, DEMO-T15) passed. DEMO-T17 (AC6, empty-cart Checkout disabled) passed only after a reviewer approved a heal of the test itself, so it is test maintenance, not a clean pass.

## Results (computed, not written by the model)
| | Baseline (clean app) | Final (after heals, BUG=all) |
|---|---|---|
| Passed | 7 | 4 |
| Failed | 0 | 3 |
| Healed (human-approved) | – | 1 |
| Manual (not automated) | 2 | 2 |

## Acceptance-criteria coverage
| AC | Cases | Results |
|---|---|---|
| AC1 | 2 | DEMO-T10: PASSED<br>DEMO-T11: manual |
| AC2 | 2 | DEMO-T11: manual<br>DEMO-T12: PASSED |
| AC3 | 2 | DEMO-T13: FAILED<br>DEMO-T14: FAILED |
| AC4 | 3 | DEMO-T13: FAILED<br>DEMO-T15: PASSED<br>DEMO-T18: manual |
| AC5 | 2 | DEMO-T16: FAILED<br>DEMO-T18: manual |
| AC6 | 3 | DEMO-T16: FAILED<br>DEMO-T17: PASSED (healed)<br>DEMO-T18: manual |

## Defects found
### Sales tax is truncated to the cent instead of rounded half-up (e.g. $3.29 instead of $3.30 on a $39.98 subtotal)
- Test: `tax is rounded half-up and the total equals subtotal plus tax @DEMO-T13` · ACs: AC3, AC4
- Expected: Per AC3/AC4: Subtotal $39.98, Tax $3.30 (39.98 × 0.0825 = 3.29835, rounded half-up), Total $43.28
- Actual: Subtotal $39.98, Tax $3.29, Total $43.27 (seen in the live app; the test log shows getByTestId('tax') resolved to '$3.29')
- Evidence: AC3 says tax is 8.25% of the subtotal, rounded half-up to the nearest cent. For subtotal $39.98, 39.98 × 0.0825 = 3.29835, which rounds half-up to $3.30. In the live app (Backpack + Bike Light) the cart shows 'Subtotal: $39.98', 'Tax (8.25%): $3.29', 'Total: $43.27'. That is truncation, not rounding. In app/public/app.js line 21, roundCents uses Math.floor(n*100)/100 when the 'total-rounding' bug flag is on (the source comment says 'BUG total-rounding: truncates instead of rounding the tax to cents'). The expected value in the test is correct, so this is not healed.

### Sales tax on a $79.98 subtotal shows $6.59 instead of $6.60 (truncation instead of half-up rounding; same root cause as the DEMO-T13 defect)
- Test: `tax is calculated on the whole subtotal, not per line @DEMO-T14` · ACs: AC3, AC4
- Expected: Per AC3/AC4: Tax $6.60 (79.98 × 0.0825 = 6.59835, rounded half-up), Total $86.58
- Actual: Tax $6.59 (from the test failure log, getByTestId('tax') resolved to '$6.59')
- Evidence: AC3: for Backpack $29.99 + Fleece Jacket $49.99 = $79.98, the tax should be 79.98 × 0.0825 = 6.59835, which rounds half-up to $6.60. The test log shows getByTestId('tax') = '$6.59'. app.js line 69 computes the tax on the whole subtotal (roundCents(subtotal * TAX_RATE)), so this is not per-line taxation. It is the same truncation defect as DEMO-T13 (roundCents uses Math.floor under the 'total-rounding' flag). The expected value is correct, so this is not healed. Not checked live: the total for this case. By the code it would be $86.57 instead of $86.58.

### Cart tax is truncated instead of rounded half-up, so the starting amounts before any removal are wrong ($3.29 / $43.27 instead of $3.30 / $43.28)
- Test: `removing products updates the badge and all amounts without a reload @DEMO-T16` · ACs: AC3, AC4, AC5
- Expected: Per AC3/AC4: Subtotal $39.98, Tax $3.30, Total $43.28
- Actual: Subtotal $39.98, Tax $3.29, Total $43.27 (seen live)
- Evidence: The test fails at the starting-state check: with Backpack + Bike Light (subtotal $39.98) the tax shows $3.29 instead of the AC3-correct $3.30 (confirmed live; total shows $43.27). This is the same truncation defect as DEMO-T13. The expected value is correct, so this is not healed. Also note: this test uses the shared checkoutButton locator (lines 163 and 177), which no longer matches because the button was renamed to 'Continue to payment'. The locator heal in the DEMO-T17 proposal fixes that for this test too, but DEMO-T16 will keep failing until the tax rounding defect is fixed. Not checked: whether the removal steps (AC5) pass once rounding is fixed.

## Test maintenance (healer)
| Test | Class | Action | Guard | Decision |
|---|---|---|---|---|
| tax is rounded half-up and the total equals subtotal plus tax @DEMO-T13 | product-bug | report-defect | clean | – |
| tax is calculated on the whole subtotal, not per line @DEMO-T14 | product-bug | report-defect | clean | – |
| removing products updates the badge and all amounts without a reload @DEMO-T16 | product-bug | report-defect | clean | – |
| checkout is disabled and cannot be activated when the cart is empty @DEMO-T17 | test-bug | heal | clean | approved: auto-approved (--yes, mock mode) |

## Exploration leads
- **testability** (test data): The product list has only 4 products: Backpack $29.99 (data-testid product-backpack), Bike Light $9.99 (product-bike-light), Bolt T-Shirt $15.99 (product-bolt-tshirt) and Fleece Jacket $49.99 (product-fleece-jacket). None of the plan's SKUs exist (P-1000, P-0500a/b, P-5000, P-0006, P-0007, P-0001, P-1999a/b, P-0010, P-0020, P-0462, P-100000). The catalogue is hard-coded in /app.js (const PRODUCTS), and the only API call is GET /api/config, which returned {"bugs":[]}. I found no way to seed products. TC1, TC3, TC4, TC5 and TC6 can't run as written. They need a seeding hook or fixture catalogue, or must be re-derived from the 4 real prices.
- **suspected-defect** (badge / persistence): The cart doesn't survive a reload. I signed in, added Backpack and Bike Light (badge 2) and reloaded. The app went back to the Sign in form. After signing in again the badge was 0. No localStorage, sessionStorage or cookies were set, and /app.js keeps the cart in an in-memory Map. This contradicts the reload step in TC1 ('Badge still shows 2'). TC7's reload step ('removals were saved') can only pass trivially. I don't know whether the story itself requires persistence, so this needs confirming against the story text.
- **testability** (checkout routing): The app is a single page: every view (login, products, cart, checkout, confirmation) is at http://localhost:3000/, and views switch with the hidden attribute. Checkout and Place order send no network requests (none were captured during checkout and order). TC8's 'URL doesn't change' and 'no checkout request' checks would pass even if checkout opened. Assert the 'Checkout' heading or #checkout-view visibility instead. TC9's 'open the checkout URL directly / replay the checkout API' can't be done: there is no such URL or API.
- **testability** (test isolation): Because the cart lives in memory and a reload signs the user out, page.goto/reload is an effective 'reset the cart' for TC4 rows, but every test must sign in again afterwards. Products appear about 150 ms after sign-in (in /app.js, setTimeout 150 ms, or 4 s if the 'slow-products' bug flag is on in /api/config). Wait for the 'Add … to cart' buttons, not a fixed delay. /api/config can also turn on 'total-rounding' (floor instead of round), 'checkout-renamed' (button label becomes 'Continue to payment') and 'zip-validation'. In this session the flag list was empty. Tests should check or pin the config, and select Checkout by #checkout-btn if the label can change.

## Open questions
- This run is labelled app variant BUG=all, but during exploration /api/config returned {"bugs":[]} (the 'total-rounding' flag was not shown as on). Which configuration did the automated tests actually run against, and does the tax truncation also happen in the configuration that will ship?
- AC3: Is tax worked out once on the whole subtotal or per line and then added up? DEMO-T14 assumes the whole subtotal.
- AC1/AC5: Must the cart stay saved after a reload or a new sign-in? Right now a reload signs the user out and empties the cart (in-memory Map, nothing saved in browser storage). This is logged as a suspected defect pending your answer.
- AC1: When the same product is added twice, does the badge count line items or units? Can quantity be changed in the cart, and within what limits?
- AC2: Is 'line price' the unit price or unit price × quantity?
- AC5: What does 'immediately' mean in a testable way (no reload, or a maximum delay)? Does lowering a quantity count as 'removing'?
- AC6: Should Checkout be enabled whenever the cart is not empty, and what should an empty cart show ($0.00 amounts, hidden amounts, or an empty-state message)?
- AC3/AC4: Must the subtotal and tax also show a $ sign and 2 decimals, and what thousands separator is expected for large amounts?
- Are discounts, shipping, fees, tax-exempt items or location-based tax rates in scope, and what should guests (not signed in) see?
- Can a seeding hook or fixture catalogue be provided, so rounding edge cases like a $10.00 subtotal can be tested? The current catalogue is hard-coded to 4 products.

## Agent cost
| Stage | Turns | Duration | Cost (USD, estimate) |
|---|---|---|---|
| story | 3 | 19s | 0.079 |
| plan | 3 | 128s | 0.378 |
| explore | 45 | 137s | 0.618 |
| generate | 14 | 152s | 0.624 |
| generate-fix | 16 | 80s | 0.457 |
| heal | 11 | 90s | 0.448 |
| report | 2 | 15s | 0.089 |
| **total** | | | **2.693** |
