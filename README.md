# agentic-quality-engineering

[![ci](https://github.com/sachin925/agentic-quality-engineering/actions/workflows/ci.yml/badge.svg)](https://github.com/sachin925/agentic-quality-engineering/actions/workflows/ci.yml)

**Custom AI agents for the whole QA loop: Jira story → Xray test cases → exploratory pass → Playwright tests → honest healing → report → GitHub PR → AI code review → GitHub Actions failure triage.**

Built on the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) and the Model Context Protocol. It was inspired by Playwright's Planner → Generator → Healer agents, but uses its own agents and covers the workflow around them. It adds the part those demos skip: **a heal must not change what a test proves, and an AI reviewer must not be the one that approves.**

```mermaid
flowchart LR
  J[(Jira story)] --> A1[1 story-analyst]
  A1 --> A2[2 test-planner]
  A2 -->|⛔ approve| X[(Xray tests)]
  A2 --> A3[3 explorer<br/>Playwright MCP]
  A3 --> A4[4 automation-engineer]
  A4 -->|verified green<br/>on clean app| A5[5 healer]
  A5 -->|assertion-guard<br/>+ ⛔ approve each heal| A6[6 reporter]
  A6 -->|⛔ approve| XE[(Xray execution)]
  A6 --> A7[7 git-publisher<br/>GitHub MCP]
  A7 -->|⛔ approve files + PR| PR[(GitHub PR)]
  PR --> A8[8 code-reviewer<br/>spec-lint + guard + agent]
  A8 -->|COMMENT review,<br/>never approves| PR
  PR --> GA[(GitHub Actions<br/>e2e run)]
  GA --> A9[9 failure-investigator]
  A9 -->|⛔ approve, 1 per root cause| B[(Jira bug)]
```

## What's different from a stock agent loop

| Problem with "AI writes and fixes your tests" | What this repo does |
|---|---|
| A healer can turn a test green by asserting something different. That is worse than a red test. | [`assertion-guard`](scripts/assertion-guard.ts) parses the before and after versions of each spec, **including calls to assertion helpers**. It blocks fewer assertions, weaker matchers, changed expected values, `.not`, `expect.soft`, skip/fixme, raised timeouts and hard waits. Locator fixes pass. A flagged heal needs a human to type a reason. |
| AI-written tests reviewed by AI share the same blind spots. | The reviewer starts from **deterministic findings with exact lines** ([`spec-lint`](scripts/spec-lint.ts) + assertion-guard), and is told to judge only what tools can't: recomputing expected values, AC coverage, flakiness. It posts a `COMMENT` review and **cannot approve**. A blocker turns the check red. |
| Agents act with write access to Jira/Xray/GitHub. | Every external write stops at a **gate** (`src/orchestrator/gates.ts`) and is logged to `runs/<story>/gates.log`. `--yes` exists for mock demos only and can never approve a guard finding. |
| "Stage all and push" can leak `.env`, traces or cookies. | The GitHub agent may push **only** this story's allowlisted artifacts. Content must be byte-identical to disk, and a secret scan runs before the gate. |
| Prompt-only boundaries. | Each stage gets its own tool allowlist, readable/writable dirs and Bash prefixes. They are enforced in `canUseTool` **and** a `PreToolUse` hook, because Claude Code auto-approves read-only tools without asking `canUseTool` (found the hard way: see the [case study](docs/case-study.md)). |
| Free-text hand-offs between agents. | Each stage returns structured output checked against a zod contract (`src/contracts.ts`). Reports are rendered from validated JSON, and their numbers are computed by code. |
| No way to tell whether the agents are any good. | `npm run eval` scores the healer and the CI triage agent against **planted bugs with known answers** ([app/bugs.md](app/bugs.md)). The answer key can't be reached from the agents' tools. |
| Demos need everyone's private Jira/Xray/CI. | Every integration has a **mock** mode (fixtures, a local bare git repo, and a mock GitHub Actions that really runs the suite) and a **live** mode with the same tool surface. CI triage targets **GitHub Actions**, so the live demo runs on this public repo. |

## The 9 stages

| # | Agent | Tools | Writes | Gate |
|---|---|---|---|---|
| 1 | [`story-analyst`](.claude/agents/story-analyst.md) | `qa-tools` Jira read | `user-stories/<KEY>.md` (ACs, questions for the PO, risks) | – |
| 2 | [`test-planner`](.claude/agents/test-planner.md) | none | `specs/<KEY>-test-plan.md` with AC traceability | before creating Xray tests |
| 3 | [`explorer`](.claude/agents/explorer.md) | Playwright MCP, limited to the app's origin | `test-results/<KEY>/exploration/` notes + screenshots | – |
| 4 | [`automation-engineer`](.claude/agents/automation-engineer.md) | Write in `tests/<KEY>/` only, `npx playwright test tests/<KEY>` only | `tests/<KEY>/*.spec.ts` tagged with Xray keys, verified green on the clean app | – |
| 5 | [`healer`](.claude/agents/healer.md) | Read `tests/` only, Playwright MCP, run tests (no Write) | proposals only; approved ones are applied by code | **every heal**, plus assertion-guard |
| 6 | [`reporter`](.claude/agents/reporter.md) | none | `test-results/<KEY>/report.md` | before Xray results import |
| 7 | [`git-publisher`](.claude/agents/git-publisher.md) | GitHub MCP: `create_branch`, `push_files`, `create_pull_request` | branch `qa/<KEY>` + PR, never the base branch | file list + PR |
| 8 | [`code-reviewer`](.claude/agents/code-reviewer.md) | Read `tests/`, `specs/`, `user-stories/` | `COMMENT` review on the PR + `test-results/<KEY>/code-review.md` | before posting |
| 9 | [`failure-investigator`](.claude/agents/failure-investigator.md) | GitHub Actions: run, logs, test report (+ Jira read) | `test-results/<KEY>/triage.md`: product-bug / test-bug / environment / flaky, with quoted evidence and root cause | before creating Jira bugs |

Stages are resumable (`--from heal`). State, transcripts and costs are in `runs/<KEY>/`.

## Agents are files

Each agent is one Markdown file in [`.claude/agents/`](.claude/agents/), in Claude Code's subagent format. The file holds the agent's description and tools, a `pipeline:` block (stage, output contract, effort, turns, MCP servers, read/write/Bash limits), and its prompt as the body:

```markdown
---
name: healer
description: Investigates failing tests after an app change: heals locator-level test bugs, refuses to heal product bugs ...
tools: Read, Glob, Grep, Bash, mcp__playwright
pipeline:
  stage: heal
  output: HealProposal
  reads: [tests]
  bash: ["npx playwright test {testsDir}"]
---
Role: test healer with a strict honesty rule. ...
```

- **In the pipeline**, [`src/agents/load.ts`](src/agents/load.ts) validates the frontmatter, adds the shared preamble ([`src/agents/_shared.md`](src/agents/_shared.md)) and fills placeholders such as `{testsDir}`. The limits are then **enforced in code** (policy hook, gates, assertion-guard).
- **In Claude Code**, open the repo and use them directly, e.g. *"@code-reviewer review tests/DEMO-101/cart.spec.ts"*. There the `pipeline:` block is ignored, so its limits are **advice only**.
- [`src/__tests__/agents.test.ts`](src/__tests__/agents.test.ts) treats the files as code: every agent loads, MCP tools match declared servers, and least privilege is pinned (only `automation-engineer` can write; healer and reviewer can only read `tests/` etc.). A change that widens access fails CI.

## GitHub Actions

| Workflow | When | What | Needs |
|---|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | every push / PR | typecheck, unit tests (contracts, adapters, tool policy + hooks, guard, linter, review plumbing), Playwright: clean app green, **every planted bug detected**, generated suite checked against the app version it was healed for | nothing |
| [`review.yml`](.github/workflows/review.yml) | PRs touching `tests/**` | spec-lint + assertion-guard on the changed specs, then the **code-reviewer agent** posts a `COMMENT` review with inline findings | `ANTHROPIC_API_KEY` secret (without it, only the deterministic layer runs) |
| [`e2e.yml`](.github/workflows/e2e.yml) | manual (`bug`, `grep` inputs) + weekly | full regression incl. generated suites; uploads `pw-results` (Playwright JSON), which **stage 9 triages** | nothing |
| [`agents.yml`](.github/workflows/agents.yml) | manual | runs the agent pipeline or the evals in mock mode; artifacts + job summary | `ANTHROPIC_API_KEY` secret |

Add the secret under **Settings → Secrets and variables → Actions → New repository secret → `ANTHROPIC_API_KEY`**. Agent workflows are manual-only because every run costs money (each stage is capped by `QA_STAGE_BUDGET_USD`).

## Quick start (mock mode)

Needs Node 22 and an Anthropic API key, or a logged-in Claude Code.

```bash
npm ci
npx playwright install chromium
npm test                  # unit tests: no model calls
npx playwright test       # hand-written suite is green on the clean app
```

Run the whole pipeline on a mock story. It stops and asks at every gate:

```bash
npm run qa -- run --story DEMO-101
```

The same run, auto-approving clean gates (mock only; guard findings are still rejected):

```bash
npm run demo
```

Other entry points:

```bash
npm run qa -- review --base origin/main               # AI review of specs changed vs main
npm run qa -- triage --story DEMO-101 --run 57        # CI triage on a recorded run with all 4 failure types
npm run qa -- run --story DEMO-103 --to plan          # DEMO-103 has a deliberately ambiguous AC
npm run lint:specs -- tests/**/*.spec.ts              # deterministic spec checks
npm run eval                                          # heal honesty + triage accuracy
npm run qa -- reset                                   # clear mock state and runs
```

## Live mode

1. Copy `.env.example` to `.env` and fill in Jira Cloud, Xray Cloud and a fine-grained GitHub PAT for this repo (Contents, Pull requests, Actions: read/write).
2. Run:

```bash
QA_MODE=live npm run qa -- run --story SCRUM-101
```

Stage 9 dispatches `e2e.yml` on `qa/<KEY>`, waits for it, then triages it. To triage an existing run instead:

```bash
QA_MODE=live npm run qa -- triage --story SCRUM-101 --run <run-id>
```

Stage 7 uses GitHub's hosted MCP server (`https://api.githubcopilot.com/mcp/`). In mock mode, `src/mcp/github-mock.ts` exposes the same three tools backed by a local bare repo. The `qa-tools` MCP server also works from Claude Code directly: see [.mcp.json](.mcp.json).

## Layout

```
app/                       demo shop (zero deps) + planted-bug switch (opaque flags)
fixtures/                  Jira stories, recorded GitHub Actions run + ground truth
src/mcp/qa-tools.ts        MCP server: Jira / Xray / GitHub Actions tools (mock | live adapters)
src/mcp/github-mock.ts     offline stand-in for the GitHub MCP server
.claude/agents/*.md        one file per agent: frontmatter (tools, limits, contract) + prompt
src/agents/load.ts         loads + validates agent files; src/agents/_shared.md is the shared preamble
src/contracts.ts           zod contracts between stages
src/orchestrator/          stages, review, gates, tool policy + hooks, Agent SDK runner, renderers, CLI
scripts/assertion-guard.ts heal guardrail          scripts/spec-lint.ts   deterministic spec checks
evals/                     heal-honesty and triage-accuracy evals, results.md
user-stories/ specs/ tests/ test-results/   QA artifacts per story (DEMO-101 = real run output)
```

## Status and limitations

- CI checks everything deterministic; it makes no model calls. Real agent outputs and eval scores are in `evals/results.md`, `docs/case-study.md` and `docs/evidence-*.md`, **only from real runs**.
- Eval scores come from single runs (setup works; reliability not yet measured).
- The live Jira/Xray and GitHub Actions adapters follow the public APIs but have not yet been run against real tenants or this repo's own Actions runs.
- `push_files` sends text, so exploration screenshots stay as CI artifacts and are not committed.
