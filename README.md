# quality-agents

**Custom AI agents for the whole QA loop: Jira story → Xray test cases → exploratory pass → Playwright tests → honest healing → report → GitHub PR → Jenkins failure triage.**

Built on the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) and the Model Context Protocol. It was inspired by Playwright's Planner → Generator → Healer agents, but uses its own agents and covers the enterprise workflow around them. It adds the part those demos skip: **a heal must not change what a test proves.**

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
  A7 -->|⛔ approve files + PR| GH[(GitHub PR)]
  GH --> CI[(Jenkins build)]
  CI --> A8[8 failure-investigator]
  A8 -->|⛔ approve| B[(Jira bug)]
```

## What's different from a stock agent loop

| Problem with "AI writes and fixes your tests" | What this repo does |
|---|---|
| A healer can turn a test green by asserting something different. That is worse than a red test. | [`assertion-guard`](scripts/assertion-guard.ts) parses the before and after versions of each spec and blocks fewer assertions, weaker matchers, changed expected values, `.not`, `expect.soft`, skip/fixme, raised timeouts and hard waits. Locator fixes pass. A flagged heal can only be approved by a human who types a reason, and that reason goes into the report. |
| Agents act with write access to Jira/Xray/GitHub. | Every external write stops at a **gate** (`src/orchestrator/gates.ts`) and is logged to `runs/<story>/gates.log`. `--yes` exists for mock demos only and can never approve a guard finding. |
| "Stage all and push" can leak `.env`, traces or cookies. | The GitHub agent may push **only** this story's allowlisted artifacts. Content must be byte-identical to disk, and a secret scan runs before the gate. This is enforced in `canUseTool`, not just asked for in the prompt. |
| Prompt-only boundaries. | Each stage gets its own tool allowlist, writable directories and Bash command prefixes, checked in code (`src/orchestrator/policy.ts`). |
| Free-text hand-offs between agents. | Each stage returns structured output checked against a zod contract (`src/contracts.ts`). Markdown artifacts are rendered from that validated JSON, and numbers in reports are computed by code, not written by the model. |
| No way to tell whether the agents are any good. | `npm run eval` scores the healer and the CI triage agent against **planted bugs with known answers** ([app/bugs.md](app/bugs.md)). |
| Demos need everyone's private Jira/Xray/Jenkins. | Every integration has a **mock** mode (fixtures plus a local store, a local bare git repo, and a mock Jenkins that really runs the suite) and a **live** mode with the same tool surface. |

## The 8 stages

| # | Agent | Tools | Writes | Gate |
|---|---|---|---|---|
| 1 | `story-analyst` | `qa-tools` Jira read | `user-stories/<KEY>.md` (ACs, questions for the PO, risks) | – |
| 2 | `test-planner` | none (pure reasoning) | `specs/<KEY>-test-plan.md` with AC traceability | before creating Xray tests |
| 3 | `explorer` | Playwright MCP, limited to the app's origin | `test-results/<KEY>/exploration/` notes + screenshots | – |
| 4 | `automation-engineer` | Read/Write in `tests/<KEY>/` only, `npx playwright test tests/<KEY>` only | `tests/<KEY>/*.spec.ts`, tagged with Xray keys, verified green on the clean app | – |
| 5 | `healer` | Read, Playwright MCP, run tests (no Write) | proposals only; the orchestrator applies approved ones | **every heal**, plus assertion-guard |
| 6 | `reporter` | none | `test-results/<KEY>/report.md` (pass/fail, AC coverage, defects, heals, cost) | before Xray results import |
| 7 | `git-publisher` | GitHub MCP: `create_branch`, `push_files`, `create_pull_request` | branch `qa/<KEY>` + PR, never the base branch | file list + PR |
| 8 | `failure-investigator` | Jenkins read tools | `test-results/<KEY>/triage.md`: product-bug / test-bug / environment / flaky, with quoted evidence | before creating Jira bugs |

Stages are resumable (`--from heal`). State, transcripts and costs live in `runs/<KEY>/`.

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
npm run qa -- triage --story DEMO-101 --build 57   # stage 8 on a recorded build with all 4 failure types
npm run qa -- run --story DEMO-103 --to plan       # DEMO-103 has a deliberately ambiguous AC
npm run eval                                       # heal honesty + triage accuracy
npm run qa -- reset                                # clear mock state and runs
```

`--bug` chooses which planted bugs the "changed app" has during the heal stage (default `all`; see [app/bugs.md](app/bugs.md)).

## Live mode

1. Copy `.env.example` to `.env` and fill in Jira Cloud, Xray Cloud, Jenkins and a fine-grained GitHub PAT (one repo; Contents + Pull requests).
2. Jenkins: `docker compose -f docker-compose.jenkins.yml up -d`, then create a Pipeline job `demo-shop-e2e` from the [Jenkinsfile](Jenkinsfile).
3. Run:

```bash
QA_MODE=live npm run qa -- run --story SCRUM-101
```

Then triage a real build:

```bash
QA_MODE=live npm run qa -- triage --story SCRUM-101 --build <n>
```

Stage 7 talks to GitHub's hosted MCP server (`https://api.githubcopilot.com/mcp/`). In mock mode, `src/mcp/github-mock.ts` exposes the same three tools backed by a local bare repo.

The `qa-tools` MCP server also works from Claude Code directly: see [.mcp.json](.mcp.json).

## Layout

```
app/                     demo shop (zero deps) + planted-bug switch
fixtures/                Jira stories, recorded Jenkins build + ground truth
src/mcp/qa-tools.ts      MCP server: Jira / Xray / Jenkins tools (mock | live adapters)
src/mcp/github-mock.ts   offline stand-in for the GitHub MCP server
src/agents/prompts.ts    one system prompt per agent
src/contracts.ts         zod contracts between stages
src/orchestrator/        stages, gates, tool policy, Agent SDK runner, renderers, CLI
scripts/assertion-guard.ts   heal guardrail (+ tests and fixtures)
evals/                   heal-honesty and triage-accuracy evals, results.md
user-stories/ specs/ tests/ test-results/   committed QA artifacts per story
```

## Status and limitations

- Unit tests, the guard and the deterministic parts (mock adapters, the mock Jenkins run, the suite with planted bugs) are tested in CI.
- Agent runs cost money and need a key, so CI makes no model calls. Real run outputs and eval scores are recorded in `evals/results.md` and `docs/case-study.md` **only after a real run**. Nothing there is hand-written.
- The live Jira/Xray/Jenkins adapters follow the public APIs, but they have not yet been run against a real tenant in this repo's history. Treat them as untested until `docs/case-study.md` says otherwise.
- `push_files` sends text, so exploration screenshots stay as CI artifacts and are not committed.
