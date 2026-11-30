#!/usr/bin/env node
// qa-agents: run the agentic QA pipeline for one Jira story.
//
//   npm run qa -- run --story DEMO-101                 # mock mode, asks at every gate
//   npm run qa -- run --story DEMO-101 --yes           # mock demo, auto-approves clean gates
//   npm run qa -- run --story DEMO-101 --from heal     # resume from a stage
//   npm run qa -- triage --story DEMO-101 --run 57     # CI triage only, on a recorded GitHub Actions run
//   npm run qa -- review --base origin/main            # review changed specs (add --pr N --post in CI)
//   QA_MODE=live npm run qa -- run --story SCRUM-101   # real Jira/Xray/GitHub (see .env.example)
import { parseArgs } from 'node:util';
import { rmSync } from 'node:fs';
import { configureGates } from './gates.js';
import { runPipeline, STAGES, type Stage, type Ctx } from './stages.js';
import { runDir } from './paths.js';
import { changedSpecs, reviewSpecs, renderReview, postReview } from './review.js';
import { writeFileSync, appendFileSync } from 'node:fs';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    story: { type: 'string' },
    mode: { type: 'string', default: process.env.QA_MODE ?? 'mock' },
    bug: { type: 'string', default: 'all' },
    from: { type: 'string' },
    to: { type: 'string' },
    yes: { type: 'boolean', default: false },
    workflow: { type: 'string', default: process.env.QA_E2E_WORKFLOW ?? 'e2e.yml' },
    run: { type: 'string' },
    base: { type: 'string', default: 'origin/main' },
    head: { type: 'string', default: 'HEAD' },
    pr: { type: 'string' },
    post: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});

const cmd = positionals[0] ?? 'help';
if (values.help || cmd === 'help') {
  console.log(`usage: qa-agents <run|triage|review|reset> --story KEY [--mode mock|live] [--bug all|none|<ids>] [--from stage] [--to stage] [--yes] [--workflow e2e.yml] [--run id]
stages: ${STAGES.join(' → ')}`);
  process.exit(0);
}
if (cmd === 'reset') {
  // Only the pipeline's own generated folders, relative to the repo root.
  for (const d of ['.qa-mock', 'runs', '.pw-output']) rmSync(d, { recursive: true, force: true });
  console.log('reset: mock state, runs and Playwright output');
  process.exit(0);
}

if (cmd === 'review') {
  // Standalone review of the specs changed between --base and --head (used by .github/workflows/review.yml).
  // --post publishes a COMMENT review to --pr; that is this command's only write, so no interactive gate.
  const specs = changedSpecs({ base: values.base!, head: values.head! });
  const storyKey = values.story ?? specs.map((s) => /^tests\/([A-Z][A-Z0-9]+-\d+)\//.exec(s.path)?.[1]).find(Boolean);
  console.log(`reviewing ${specs.length} changed spec(s)${storyKey ? ` for ${storyKey}` : ''}: ${specs.map((s) => s.path).join(', ') || '-'}`);
  reviewSpecs(specs, { runDir: runDir(`review-${values.pr ?? 'local'}`), storyKey }).then(async (r) => {
    const body = renderReview(r);
    writeFileSync('code-review.md', body);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body);
    console.log(body);
    if (values.post) {
      if (!values.pr) throw new Error('--post needs --pr <number>');
      const repo = process.env.GITHUB_REPOSITORY ?? `${process.env.GITHUB_OWNER}/${process.env.GITHUB_REPO}`;
      console.log(`posted: ${await postReview(r, specs, { mode: 'live', repo, pr: Number(values.pr) })}`);
    }
    process.exit(r.blockers ? 1 : 0);
  }, (e) => { console.error(`✗ ${(e as Error).message}`); process.exit(2); });
} else {

const mode = values.mode as 'mock' | 'live';
if (mode !== 'mock' && mode !== 'live') throw new Error('--mode must be mock or live');
if (!values.story) throw new Error('--story is required');
if (values.yes && mode === 'live') throw new Error('--yes is only allowed in mock mode: live writes always need a human.');
const isStage = (s?: string): s is Stage => !!s && (STAGES as readonly string[]).includes(s);
for (const s of [values.from, values.to]) if (s && !isStage(s)) throw new Error(`unknown stage ${s}; stages: ${STAGES.join(', ')}`);

process.env.QA_MODE = mode;
const ctx: Ctx = {
  key: values.story,
  mode,
  bug: values.bug === 'none' ? '' : values.bug!,
  runDir: runDir(values.story),
  workflow: values.workflow!,
  runId: values.run ? Number(values.run) : undefined,
  github: {
    owner: process.env.GITHUB_OWNER ?? process.env.GITHUB_REPOSITORY?.split('/')[0] ?? 'demo-owner',
    repo: process.env.GITHUB_REPO ?? process.env.GITHUB_REPOSITORY?.split('/')[1] ?? 'agentic-quality-engineering',
    base: process.env.GITHUB_BASE ?? 'main',
  },
};
configureGates({ autoApprove: values.yes!, auditLog: `${ctx.runDir}/gates.log` });

const from: Stage = cmd === 'triage' ? 'triage' : ((values.from as Stage) ?? 'story');
const to: Stage = cmd === 'triage' ? 'triage' : ((values.to as Stage) ?? 'triage');
console.log(`qa-agents · ${ctx.key} · mode=${mode} · stages ${from} → ${to} · heal scenario BUG=${ctx.bug || 'none'}`);
runPipeline(ctx, from, to).then(
  (s) => {
    const total = Object.values(s.costs).reduce((a, c) => a + c.costUsd, 0);
    console.log(`\nDone. Artifacts: user-stories/ specs/ tests/${ctx.key}/ test-results/${ctx.key}/ · run state: ${ctx.runDir}/ · est. cost $${total.toFixed(2)}`);
  },
  (e) => {
    console.error(`\n✗ ${(e as Error).message}`);
    process.exit(1);
  },
);
}
