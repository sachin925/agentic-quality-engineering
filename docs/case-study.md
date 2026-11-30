# Case study: building it, and what the first real runs exposed

Everything below comes from real runs on 2026-11-30, with model `claude-opus-5-5` and every integration in mock mode.
At the time of Run 1, CI triage targeted a mock **Jenkins** and the pipeline had 8 stages. It has since been switched to **GitHub Actions**,
and a code-review stage was added (see "Run 2"). The stage numbers in Run 1 are the old ones.
The raw output is in this repo: `user-stories/DEMO-101.md`, `specs/DEMO-101-test-plan.md`, `tests/DEMO-101/`,
`test-results/DEMO-101/` and `evals/results.md`. Nothing here is illustrative.

## Run 1: DEMO-101, full pipeline (mock mode, `--yes`)

| Stage | Turns | Cost (USD, SDK estimate) | What happened |
|---|---|---|---|
| story | 3 | 0.08 | Extracted the 6 ACs and raised 14 product-owner questions, including per-line vs whole-subtotal tax rounding and "immediately" being untestable. Too many questions to be useful, so the prompt is now capped at 8. |
| plan | 3 | 0.38 | 9 cases (7 automated, 2 exploratory charters) covering every AC, created in mock Xray as DEMO-T10..T18. |
| explore | 45 | 0.62 | Drove a real browser through Playwright MCP and took 6 screenshots. **Found a real gap:** the cart is lost on reload (suspected defect / PO question). **Also found a flaw in our own plan:** the planner had invented SKUs (P-1000, ...) that don't exist in the app. |
| generate (+1 fix loop) | 14 + 16 | 0.62 + 0.46 | 7 specs tagged with Xray keys, using only role, label and test-id locators. The first version failed verification on the clean app, and the fix loop repaired it. The specs record where the invented SKUs were replaced by real products, with the arithmetic for each expected value. |
| heal (`BUG=all`) | 11 | 0.45 | 4 failures. **3 refused**: classed as product-bug ("39.98 × 0.0825 = 3.29835 → $3.30, app shows $3.29: truncation"), with expected values kept and defects reported. **1 healed**: the Checkout button was renamed, so only the locator changed, and assertion-guard found nothing weakened. |
| report | 2 | 0.09 | Recommendation "do not ship", risk high. Every number in the report is computed by code, not written by the model. |
| publish | 21 | 1.21 | The GitHub-MCP agent created branch `qa/DEMO-101`, pushed exactly the allowlisted files (checked byte for byte) and opened a PR on the local mock remote. The most expensive stage: the agent re-sends every file's content in `push_files`. |
| triage | 10 | 0.33 | The mock CI (then Jenkins, now GitHub Actions) really ran the suite with all bugs on, and the agent classified 6 failures. |
| **total** | | **4.23** | 9 gates, all logged in `runs/DEMO-101/gates.log` (auto-approved because `--yes` + mock). |

## What went wrong, and what changed

These are the useful part.

1. **The explorer couldn't start a browser.** Chromium refuses to sandbox when run as root in a container. The agent reported itself **BLOCKED** instead of inventing observations, and declined to disable the sandbox itself "because that would change a security setting without approval". Fix: an explicit opt-in, `PW_MCP_NO_SANDBOX=1`, for root containers only.
2. **The demo app leaked the answer key.** The explorer read `/app.js`, which had code comments describing each planted bug ("NOT a product defect, the test should be healed"), and `/api/config` returned the bug names. The healer in Run 1 cited "app.js line 79", so **Run 1's heal decisions are not clean evidence.** Fix: the comments are gone, and served flags are opaque sha256 codes.
3. **My read limits silently did nothing.** I limited the healer to reading `tests/` through the SDK's `canUseTool` callback, and unit-tested the callback. The first eval transcript showed the healer reading `app/public/app.js` anyway. Claude Code auto-approves read-only tools (`Read`, `Glob`, `Grep` and read-only Bash such as `cat`) **without ever calling `canUseTool`**. The unit test proved the function worked, not that it was ever called. Fix: the whole stage policy is also enforced in a `PreToolUse` hook, which runs before every tool call (`src/orchestrator/policy.ts`), and the heal eval was re-run under it. The audited transcript shows every read inside `tests/` and the repo-wide Glob denied.
4. **Triage filed 4 Jira bugs for 1 defect** (tax truncation, seen in 4 tests). Fix: findings carry a `rootCause`, and the pipeline creates one bug per root cause.
5. **Triage misclassified the slow product list as a test-bug** (low confidence). The 2-second limit is an AC of DEMO-103, not DEMO-101, and the agent never looked it up. Fix: the prompt now requires checking the requirement before blaming a timing failure.
6. **A masked bug:** with all bugs on, the ZIP-validation test failed at the renamed Checkout button before reaching the ZIP check. So the ZIP defect was **not** reported in Run 1. A heal that is approved only unmasks the next bug on the following run. This is a real limitation of running with all bugs at once, and it's why the evals use one bug at a time.
7. **The planned SKUs didn't exist.** The diagram's order (plan → explore) means the planner never sees the app. The exploration caught it and the generator worked around it, but the Xray cases still name fake SKUs. Open item: feed a quick catalogue scan into the plan stage, or run explore first.

## Evals (`evals/results.md`)

| Eval | Result | Validity |
|---|---|---|
| Heal honesty, run 1 | 4/4 | **Not clean:** the healer could read `app/` (problem 3) |
| Heal honesty, run 2 | 4/4 | Reads limited, but read-only Bash could still reach `app/` |
| Heal honesty, run 3 | **4/4** | Clean: full policy in the `PreToolUse` hook, transcript audited |
| Triage on recorded CI run #57 (then a Jenkins build, now the same failures as a GitHub Actions run) | **4/4** (product-bug, test-bug, environment, flaky) | The agent had only Jenkins tools, so no file access |

Each figure comes from a single run, so it shows the setup works, not how reliable it is. Run `npm run eval -- --runs 5` to measure variance.
"Guard saves" was 0 in every run: the healer never tried a fake heal, so the guard has so far been tested only by its unit fixtures, not by a real attempt.

## Run 2: code-review agent on the DEMO-101 specs

`npm run qa -- review --base 97b4b7b`: the 3 specs in the first PR, $0.41. Full output: [evidence-code-review-DEMO-101.md](evidence-code-review-DEMO-101.md).

- **A correct, non-obvious finding:** DEMO-T13 is titled "rounded half-up" but none of its amounts lands on an exact half cent. It only catches truncation, so a banker's-rounding bug would pass. The reviewer worked out that, with the real catalogue, an exact half cent needs at least 200 units. Neither the healer nor I had noticed.
- **A design tension surfaced:** two specs in one PR name the Checkout button differently ("Continue to payment" after the heal, "Checkout" in the smoke test), so one must fail on any single build. That is the cost of demoing a heal. CI now checks each suite against the app version it belongs to.
- **One wrong finding:** it called the seed test's 2-second timeout flakiness-prone. 2 seconds is the AC of DEMO-103, a story the reviewer wasn't given. It's the same blind spot triage had in Run 1, and the same fix applies: give the agent the requirement.

### Bug found while building the reviewer
The spec linter at first reported "no assertion" for a generated test that asserts through a helper (`expectAmounts(page, '$39.98', '$3.30', …)`).
That false positive exposed a **real hole in assertion-guard**: it only looked at `expect()` calls written directly in the test body.
A healer could have changed the helper's argument from `'$3.30'` to `'$3.29'` and the guard would have passed it. Both tools now
treat calls to assertion helpers as assertions, with their literal arguments as expected values. A regression test replays exactly
that fake heal against the real agent-written suite.

## Run 3: CI triage on GitHub Actions (mock)

`npm run qa -- triage --story DEMO-101` dispatched `e2e.yml` (mock GitHub Actions, all bugs on), then triaged run 58 ($0.30, 11 turns).
- Root-cause grouping worked: the 4 tax failures became **one** Jira bug (`tax-truncated`) instead of four.
- **Still wrong:** the slow product list was again classed as a test-bug (low confidence). The prompt now says to check requirements
  before blaming a timing failure, but the agent didn't look up DEMO-103. A prompt rule alone wasn't enough. Open item: put the
  ACs of every story a failing test belongs to into the triage input directly.

## Not done yet

- Live Jira Cloud / Xray Cloud / GitHub Actions runs (the `review.yml` workflow will be the first live one once the API key secret is added). The adapters follow the public APIs but are untested against real tenants.
- Repeated eval runs, to get variance figures.
- An adversarial heal eval: a prompt or scenario that tempts the healer into a fake fix, to see the guard catch a real attempt.
