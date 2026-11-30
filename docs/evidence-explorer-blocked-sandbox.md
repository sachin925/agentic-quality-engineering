# Exploration notes: DEMO-101

> Exploratory session run by the `explorer` agent through Playwright MCP. This is agent exploration,
> not manual testing: treat suspected defects as leads for a human to confirm.

**Charter:** Explore DEMO-101 (cart badge, cart lines, 8.25% tax rounding, total formatting, removal and the empty-cart Checkout state) against test plan TC1–TC9 at http://localhost:3000 as standard_user/secret, focusing on the P1 cases (TC1, TC3, TC4, TC5, TC7, TC8) and the risky edges. RESULT: BLOCKED. I couldn't open the browser, so I explored no part of the app.

| Area | Kind | Observation | ACs | Screenshot |
|---|---|---|---|---|
| environment | testability | The exploration is blocked. I made two browser_navigate calls to http://localhost:3000 and both failed before any page loaded. The Playwright MCP Chromium (/opt/pw-browsers/chromium-1243) exited with code 1, and the log said: 'Running as root without --no-sandbox is not supported. See https://crbug.com/638180' and 'Chromium sandboxing failed!'. I didn't reach the app, so I don't know whether the app server on port 3000 is up. I didn't sign in, run any test plan step or take any screenshots. I chose not to get around this by starting my own Chromium with the sandbox turned off through browser_run_code_unsafe, because that would change a security setting of the environment without approval. To fix it, either run the MCP server as a non-root user, or configure it to launch Chromium with chromiumSandbox: false or --no-sandbox (for example through the MCP launch options or config file). Then run this charter again. |  |  |
| TC1/TC3/TC4/TC5/TC7/TC8 (P1) | question | None of the P1 cases were checked, so these are all still unknown: whether an empty cart's badge shows 0 or is hidden (TC1), whether line prices use 2 decimals (TC3), whether tax rounds half-up at 0.825 and 4.125 (TC4), whether tax is calculated on the whole subtotal or per line (TC5), whether removals update the cart without a reload (TC7), and whether Checkout is disabled when the cart is empty (TC8). There is no evidence yet to confirm or contradict any AC. | AC1, AC2, AC3, AC4, AC5, AC6 |  |
| TC2/TC6/TC9 (P2 and charters) | question | These were not explored either, so these are still open: whether the badge counts lines or units and what a double-click does (AC1), what the line price shows at quantity 2 (AC2), the thousands-separator format for $1,082.50 vs $1082.50 (AC4), how the empty cart shows amounts (AC6), how long updates take after a removal (AC5), whether a disabled Checkout can be bypassed (open the URL directly or replay the API call), and whether two open tabs stay in sync. | AC1, AC2, AC4, AC5, AC6 |  |

## Locator notes for automation
- None collected. The browser never launched (Chromium sandbox error when running as root), so I couldn't see any roles, accessible names, labels or data-testid values. The generator shouldn't assume any locators from this run.
