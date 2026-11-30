// The eight pipeline stages. Agents make judgement calls; code does the deterministic parts
// (running suites, rendering, computing metrics) and every external write goes through a gate.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, cpSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import * as C from '../contracts.js';
import * as P from '../agents/prompts.js';
import { runAgent, type StageRun } from './agent.js';
import { gate } from './gates.js';
import { startApp, runSuite, BASE_URL } from './app.js';
import { storyPaths } from './paths.js';
import { renderStory, renderPlan, renderExploration, renderReport, renderTriage, type HealDecision } from './render.js';
import { compare } from '../../scripts/assertion-guard.js';
import { getAdapters } from '../mcp/adapters/index.js';
import type { CiCase } from '../mcp/adapters/types.js';
import { MOCK_DIR } from '../mcp/adapters/mock/state.js';
import { changedSpecs, reviewSpecs, renderReview, postReview, type DiffSource } from './review.js';

export const STAGES = ['story', 'plan', 'explore', 'generate', 'heal', 'report', 'publish', 'review', 'triage'] as const;
export type Stage = (typeof STAGES)[number];

export interface Ctx {
  key: string;
  mode: 'mock' | 'live';
  bug: string; // app variant for the heal stage ("the app changed")
  runDir: string;
  workflow: string; // GitHub Actions workflow file that runs the e2e suite, e.g. e2e.yml
  runId?: number; // triage an existing workflow run instead of dispatching one
  github: { owner: string; repo: string; base: string };
}

interface State {
  requirement?: C.Requirement;
  plan?: C.TestPlan;
  xray?: C.XrayMapping;
  exploration?: C.Exploration;
  generation?: C.Generation;
  baseline?: CiCase[];
  heals?: HealDecision[];
  final?: CiCase[];
  report?: C.ReportSummary;
  xrayExecution?: string;
  publish?: C.PublishResult;
  review?: { verdict: string; blockers: number; url?: string };
  triage?: C.Triage;
  bugs?: Record<string, string>;
  costs: Record<string, { costUsd: number; turns: number; durationMs: number }>;
}

// ---------- state ----------
const stateFile = (ctx: Ctx) => join(ctx.runDir, 'state.json');
export const loadState = (ctx: Ctx): State => (existsSync(stateFile(ctx)) ? JSON.parse(readFileSync(stateFile(ctx), 'utf8')) : { costs: {} });
const saveState = (ctx: Ctx, s: State) => { mkdirSync(ctx.runDir, { recursive: true }); writeFileSync(stateFile(ctx), JSON.stringify(s, null, 2)); };
const track = (s: State, stage: string, r: StageRun<unknown>) => { s.costs[stage] = { costUsd: r.costUsd, turns: r.turns, durationMs: r.durationMs }; };
const need = <T,>(v: T | undefined, what: string): T => { if (v === undefined) throw new Error(`Missing ${what}: run the earlier stage first (or drop --from).`); return v; };
const write = (path: string, content: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, content); };

// ---------- MCP servers ----------
const tsx = (file: string, env: Record<string, string> = {}): McpServerConfig => ({
  type: 'stdio', command: process.execPath, args: ['--import', 'tsx', file],
  env: { ...process.env as Record<string, string>, ...env },
});
const qaTools = (ctx: Ctx) => ({ 'qa-tools': tsx('src/mcp/qa-tools.ts', { QA_MODE: ctx.mode }) });
const playwrightMcp = (outputDir: string): Record<string, McpServerConfig> => ({
  playwright: {
    type: 'stdio', command: 'npx',
    args: ['@playwright/mcp', '--headless', '--isolated', '--output-dir', outputDir, '--allowed-origins', BASE_URL,
      ...(process.env.PW_CHROMIUM_PATH ? ['--executable-path', process.env.PW_CHROMIUM_PATH] : []),
      // Opt-in for root-run containers only (Chromium refuses to sandbox as root). Never the default.
      ...(process.env.PW_MCP_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])],
  },
});
function githubMcp(ctx: Ctx): Record<string, McpServerConfig> {
  if (ctx.mode === 'mock') return { github: tsx('src/mcp/github-mock.ts') };
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is required in live mode (fine-grained PAT: contents + pull requests write on one repo)');
  return { github: { type: 'http', url: process.env.GITHUB_MCP_URL ?? 'https://api.githubcopilot.com/mcp/', headers: { Authorization: `Bearer ${token}` } } };
}

// ---------- 1. story ----------
async function story(ctx: Ctx, s: State) {
  const r = await runAgent({
    stage: 'story', runDir: ctx.runDir, systemPrompt: P.STORY_ANALYST, schema: C.Requirement,
    prompt: `Analyse Jira story ${ctx.key} for testing.`,
    builtinTools: [], autoAllow: ['mcp__qa-tools__jira_get_issue', 'mcp__qa-tools__jira_search'],
    mcpServers: qaTools(ctx), effort: 'medium', maxTurns: 8,
  });
  s.requirement = r.output; track(s, 'story', r);
  write(storyPaths(ctx.key).story, renderStory(r.output, ctx.mode === 'mock' ? `(mock fixture fixtures/jira/${ctx.key}.json)` : ctx.key));
}

// ---------- 2. plan + Xray ----------
async function plan(ctx: Ctx, s: State) {
  const req = need(s.requirement, 'requirement');
  const r = await runAgent({
    stage: 'plan', runDir: ctx.runDir, systemPrompt: P.TEST_PLANNER, schema: C.TestPlan,
    prompt: `Requirement (validated JSON):\n${JSON.stringify(req, null, 2)}`,
    builtinTools: [], autoAllow: [], maxTurns: 4,
  });
  s.plan = r.output; track(s, 'plan', r);
  const uncovered = req.acceptanceCriteria.map((a) => a.id).filter((id) => !r.output.testCases.some((t) => t.coversAC.includes(id)));
  if (uncovered.length) console.warn(`⚠ plan leaves ${uncovered.join(', ')} uncovered`);
  write(storyPaths(ctx.key).plan, renderPlan(r.output));

  const table = r.output.testCases.map((t) => `  ${t.id.padEnd(5)} ${t.priority} ${t.automate ? 'auto  ' : 'manual'} ${t.coversAC.join(',').padEnd(10)} ${t.title}`).join('\n');
  const d = await gate(`Create ${r.output.testCases.length} tests in Xray (${ctx.mode}) linked to ${ctx.key}`,
    `${table}\n\nFull plan: ${storyPaths(ctx.key).plan}${uncovered.length ? `\n⚠ Uncovered ACs: ${uncovered.join(', ')}` : ''}`);
  if (!d.approved) throw new Error(`Xray creation rejected (${d.reason}). Edit ${storyPaths(ctx.key).plan} inputs or re-run --from plan.`);
  const created = await getAdapters(ctx.mode).xray.createTests(ctx.key, r.output.testCases.map((t) => ({
    summary: t.title, labels: ['qa-agent', t.automate ? 'automated' : 'manual'],
    steps: t.steps.map((st) => ({ action: st.action, data: st.data, result: st.expected })),
  })));
  s.xray = r.output.testCases.map((t, i) => ({ testCaseId: t.id, xrayKey: created[i]!.key }));
  write(storyPaths(ctx.key).plan, renderPlan(r.output, s.xray));
}

// ---------- 3. exploratory pass ----------
async function explore(ctx: Ctx, s: State) {
  const p = need(s.plan, 'plan');
  const dir = storyPaths(ctx.key).exploration;
  mkdirSync(dir, { recursive: true });
  const app = await startApp('');
  try {
    const r = await runAgent({
      stage: 'explore', runDir: ctx.runDir, systemPrompt: P.EXPLORER, schema: C.Exploration,
      prompt: `App URL: ${BASE_URL} (users: standard_user / locked_user, password: secret).
Charter: explore ${ctx.key} against its test plan, focusing on the P1 cases and the risky edges.
Name screenshots <short-area>.png.\n\nTest plan:\n${JSON.stringify(p.testCases, null, 2)}`,
      builtinTools: [], autoAllow: ['mcp__playwright'], mcpServers: playwrightMcp(dir), maxTurns: 60,
    });
    s.exploration = r.output; track(s, 'explore', r);
    write(join(dir, 'observations.md'), renderExploration(r.output));
  } finally { app.kill(); }
}

// ---------- 4. generate ----------
async function generate(ctx: Ctx, s: State) {
  const p = need(s.plan, 'plan'), map = need(s.xray, 'xray mapping');
  const { testsDir } = storyPaths(ctx.key);
  const cases = p.testCases.filter((t) => t.automate).map((t) => ({ ...t, xrayKey: map.find((m) => m.testCaseId === t.id)!.xrayKey }));
  const app = await startApp('');
  try {
    let feedback = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = await runAgent({
        stage: attempt === 1 ? 'generate' : 'generate-fix', runDir: ctx.runDir, systemPrompt: P.AUTOMATION_ENGINEER, schema: C.Generation,
        prompt: `Write specs into ${testsDir}/ (create it). App is running at ${BASE_URL}.
Test cases to automate (with Xray keys):\n${JSON.stringify(cases, null, 2)}
${s.exploration ? `\nLocator notes from exploration:\n${s.exploration.locatorNotes.map((l) => `- ${l}`).join('\n')}` : ''}${feedback}`,
        builtinTools: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'], autoAllow: ['Read', 'Glob', 'Grep'],
        policy: { writableDirs: [testsDir], bashPrefixes: [`npx playwright test ${testsDir}`] },
      });
      s.generation = r.output; track(s, attempt === 1 ? 'generate' : 'generate-fix', r);
      const res = runSuite([testsDir], '');
      s.baseline = res.cases;
      const failing = res.cases.filter((c) => c.status === 'FAILED');
      if (!failing.length) break;
      feedback = `\n\nVerification run against the CLEAN app failed for:\n${failing.map((f) => `- ${f.name}: ${f.errorDetails?.slice(0, 600)}`).join('\n')}\nThe clean app meets the ACs, so these are test problems: fix them.`;
      if (attempt === 2) console.warn(`⚠ ${failing.length} generated test(s) still fail on the clean app; they are reported as such.`);
    }
  } finally { app.kill(); }
  // Baseline snapshot: the guard compares heals against what was generated and verified here.
  cpSync(testsDir, join(ctx.runDir, 'generated'), { recursive: true });
}

// ---------- 5. execute & heal ----------
function unifiedDiff(a: string, b: string, label: string): string {
  const dir = join(process.cwd(), '.pw-output', 'diff'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a'), a); writeFileSync(join(dir, 'b'), b);
  const r = spawnSync('git', ['diff', '--no-index', '--no-color', '-U2', join(dir, 'a'), join(dir, 'b')], { encoding: 'utf8' });
  return r.stdout.split('\n').slice(4).join('\n').replace(/^/, `--- ${label}\n`);
}

async function heal(ctx: Ctx, s: State) {
  const { testsDir } = storyPaths(ctx.key);
  const first = runSuite([testsDir], ctx.bug);
  const failures = first.cases.filter((c) => c.status === 'FAILED');
  s.heals = [];
  if (!failures.length) { s.final = first.cases; console.log(`✓ all tests pass with BUG=${ctx.bug || '(none)'}; nothing to heal`); return; }

  const app = await startApp(ctx.bug);
  try {
    const r = await runAgent({
      stage: 'heal', runDir: ctx.runDir, systemPrompt: P.HEALER, schema: C.HealProposal,
      prompt: `The app at ${BASE_URL} has changed. These tests in ${testsDir}/ now fail:\n${failures.map((f) => `- ${f.name} (${f.className})\n  ${f.errorDetails?.slice(0, 800)}`).join('\n')}
\nAcceptance criteria:\n${need(s.requirement, 'requirement').acceptanceCriteria.map((a) => `${a.id}: ${a.text}`).join('\n')}`,
      // Read is NOT auto-allowed here: the healer may only read tests/, never app/, fixtures/ or evals/.
      builtinTools: ['Read', 'Glob', 'Grep', 'Bash'], autoAllow: ['mcp__playwright'],
      mcpServers: playwrightMcp(join('.pw-output', 'heal')),
      policy: { readableDirs: ['tests'], bashPrefixes: [`npx playwright test ${testsDir}`] },
    });
    track(s, 'heal', r);
    for (const prop of r.output.proposals) {
      if (prop.action !== 'heal' || !prop.newFileContent) { s.heals.push({ proposal: prop, guardFindings: [], approved: false }); continue; }
      const file = relative(process.cwd(), prop.file);
      if (!file.startsWith(testsDir + '/')) { s.heals.push({ proposal: prop, guardFindings: [`refused: ${file} is outside ${testsDir}`], approved: false }); continue; }
      const before = readFileSync(file, 'utf8');
      const findings = compare(before, prop.newFileContent, file).map((f) => `${f.rule}: ${f.detail}`);
      const d = await gate(`Heal ${prop.testTitle}`,
        `Class: ${prop.classification}\nWhy: ${prop.rationale}\n\n${unifiedDiff(before, prop.newFileContent, file)}\n` +
        (findings.length ? `\n🚨 assertion-guard findings: this heal changes WHAT the test proves:\n${findings.map((f) => `   - ${f}`).join('\n')}\n` : '\n✓ assertion-guard: no weakened assertions\n'),
        { requireNote: findings.length > 0 });
      if (d.approved) writeFileSync(file, prop.newFileContent);
      s.heals.push({ proposal: { ...prop, newFileContent: undefined }, guardFindings: findings, approved: d.approved, note: d.approved ? d.note : d.reason });
    }
  } finally { app.kill(); }
  s.final = runSuite([testsDir], ctx.bug).cases;
}

// ---------- 6. report ----------
async function report(ctx: Ctx, s: State) {
  const p = need(s.plan, 'plan'), final = need(s.final, 'final results'), baseline = need(s.baseline, 'baseline results');
  const facts = {
    story: s.requirement, finalResults: final.map((c) => ({ name: c.name, status: c.status })),
    heals: (s.heals ?? []).map((h) => ({ test: h.proposal.testTitle, class: h.proposal.classification, action: h.proposal.action, approved: h.approved, guard: h.guardFindings })),
    defects: (s.heals ?? []).filter((h) => h.proposal.action === 'report-defect').map((h) => h.proposal.defect),
    explorationLeads: s.exploration?.observations.filter((o) => o.kind !== 'info'),
    manualCases: p.testCases.filter((t) => !t.automate).map((t) => t.title),
  };
  const r = await runAgent({
    stage: 'report', runDir: ctx.runDir, systemPrompt: P.REPORTER, schema: C.ReportSummary,
    prompt: `Facts for ${ctx.key} (app variant BUG=${ctx.bug || 'none'}):\n${JSON.stringify(facts, null, 2)}`,
    builtinTools: [], autoAllow: [], effort: 'medium', maxTurns: 3,
  });
  s.report = r.output; track(s, 'report', r);

  const d = await gate(`Import results into Xray (${ctx.mode}) as a Test Execution for ${ctx.key}`, `JUnit: .pw-output/junit.xml (${final.length} tests)`);
  if (d.approved) s.xrayExecution = (await getAdapters(ctx.mode).xray.importJunit(readFileSync('.pw-output/junit.xml', 'utf8'), { storyKey: ctx.key })).executionKey;

  write(storyPaths(ctx.key).report, renderReport({
    key: ctx.key, plan: p, map: s.xray ?? [], baseline, final, bug: ctx.bug, heals: s.heals ?? [], exploration: s.exploration,
    summary: r.output, costs: s.costs, xrayExecution: s.xrayExecution,
  }));
  writeFileSync(join(storyPaths(ctx.key).resultsDir, 'results.json'), JSON.stringify({ baseline, final }, null, 2));
}

// ---------- 7. publish (GitHub MCP agent) ----------
const SECRET_PATTERNS: [string, RegExp][] = [
  ['Anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/], ['GitHub token', /\b(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/], ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/], ['Atlassian token', /\bATATT[A-Za-z0-9_-]{20,}/],
  ['Password assignment', /\b(password|passwd|secret|token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i],
];
const TEXT_EXT = /\.(md|ts|js|json|txt|xml|csv|ya?ml)$/i;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
}

/** The exact set of files a story may publish. "Stage all" means all of this, never `git add -A`. */
export function publishableFiles(key: string): { files: string[]; skipped: string[] } {
  const sp = storyPaths(key);
  const all = [sp.story, sp.plan, ...walk(sp.testsDir), ...walk(sp.resultsDir)].filter((f) => existsSync(f));
  // Raw browser snapshots (page-*.yml) and binaries are tool output, not QA artifacts.
  const keep = (f: string) => TEXT_EXT.test(f) && !/exploration\/page-[^/]*\.ya?ml$/.test(f);
  return { files: all.filter(keep), skipped: all.filter((f) => !keep(f)) };
}

export function secretScan(files: string[]): string[] {
  return files.flatMap((f) => { const t = readFileSync(f, 'utf8'); return SECRET_PATTERNS.filter(([, re]) => re.test(t)).map(([n]) => `${f}: looks like a ${n}`); });
}

async function publish(ctx: Ctx, s: State) {
  const { files, skipped } = publishableFiles(ctx.key);
  const hits = secretScan(files);
  if (hits.length) throw new Error(`Secret scan blocked publishing:\n${hits.join('\n')}`);
  const branch = `qa/${ctx.key}`, { owner, repo, base } = ctx.github;
  const summary = s.report ? `**${s.report.recommendation}** (risk ${s.report.releaseRisk}). ${s.report.executiveSummary}` : '';
  const title = `QA: ${ctx.key} ${s.requirement?.title ?? ''}`.trim();
  const body = `${summary}\n\nArtifacts: story analysis, test plan, Playwright specs, exploration notes, report${s.triage ? ', CI triage' : ''}.\nReport: \`${storyPaths(ctx.key).report}\`\n\n_Generated by qa-agent-pipeline; every external write was human-approved._`;
  const message = `qa(${ctx.key}): test plan, specs and report`;
  const allowed = new Set(files);

  const r = await runAgent({
    stage: 'publish', runDir: ctx.runDir, systemPrompt: P.GIT_PUBLISHER, schema: C.PublishResult,
    prompt: `Repository: ${owner}/${repo}. Base branch: ${base}. New branch: ${branch}.
Files to commit (exactly these, read each one first):\n${files.map((f) => `- ${f}`).join('\n')}
Commit message: ${message}\nPR title: ${title}\nPR body:\n${body}`,
    builtinTools: ['Read'], autoAllow: ['Read'], mcpServers: githubMcp(ctx), effort: 'medium', maxTurns: 30,
    policy: { checks: {
      mcp__github__create_branch: (i) => (i.branch === branch && (i.from_branch ?? base) === base && i.owner === owner && i.repo === repo
        ? undefined : { behavior: 'deny', message: `Only ${owner}/${repo} branch ${branch} from ${base} may be created.` }),
      mcp__github__push_files: async (i) => {
        const pushed = (i.files as { path: string; content: string }[]) ?? [];
        const problems: string[] = [];
        if (i.branch !== branch) problems.push(`branch must be ${branch}`);
        if (i.owner !== owner || i.repo !== repo) problems.push(`repo must be ${owner}/${repo}`);
        for (const f of pushed) {
          if (!allowed.has(f.path)) problems.push(`not in allowlist: ${f.path}`);
          else if (f.content !== readFileSync(f.path, 'utf8')) problems.push(`content differs from disk: ${f.path}`);
        }
        for (const f of allowed) if (!pushed.some((p) => p.path === f)) problems.push(`missing: ${f}`);
        if (problems.length) return { behavior: 'deny', message: problems.join('; ') };
        const d = await gate(`Push ${pushed.length} files to ${owner}/${repo}@${branch}`,
          `${pushed.map((f) => `  ${f.path} (${f.content.length} B)`).join('\n')}\n\nCommit: ${message}\nSecret scan: clean · content verified byte-identical to disk` +
          (skipped.length ? `\nNot pushed (binaries and raw browser snapshots, kept as CI artifacts): ${skipped.length} file(s)` : ''));
        return d.approved ? undefined : { behavior: 'deny', message: `Reviewer rejected the push: ${d.reason}` };
      },
      mcp__github__create_pull_request: async (i) => {
        if (i.head !== branch || i.base !== base) return { behavior: 'deny', message: `PR must be ${branch} -> ${base}` };
        const d = await gate(`Open PR ${branch} → ${base} on ${owner}/${repo}`, `Title: ${i.title}\n\n${i.body ?? ''}`);
        return d.approved ? undefined : { behavior: 'deny', message: `Reviewer rejected the PR: ${d.reason}` };
      },
    } },
  });
  s.publish = r.output; track(s, 'publish', r);
  if (r.output.problems.length) console.warn(`⚠ publish problems:\n${r.output.problems.join('\n')}`);
}

// ---------- 8. code review of the test-script PR ----------
async function review(ctx: Ctx, s: State) {
  const pr = Number(/\/pull\/(\d+)/.exec(s.publish?.pullRequestUrl ?? '')?.[1]);
  if (!pr) throw new Error('No pull request from the publish stage to review.');
  const branch = `qa/${ctx.key}`;
  let src: DiffSource;
  if (ctx.mode === 'mock') src = { gitArgs: ['--git-dir', join(MOCK_DIR, 'remote.git')], base: ctx.github.base, head: branch };
  else {
    spawnSync('git', ['fetch', '-q', 'origin', ctx.github.base, branch]);
    src = { base: `origin/${ctx.github.base}`, head: `origin/${branch}` };
  }
  const specs = changedSpecs(src);
  const result = await reviewSpecs(specs, { runDir: ctx.runDir, storyKey: ctx.key });
  if (result.run) track(s, 'review', result.run);
  const body = renderReview(result);
  write(join(storyPaths(ctx.key).resultsDir, 'code-review.md'), body);
  const d = await gate(`Post review (${result.review.verdict}, ${result.blockers} blocker(s)) on PR #${pr}`, body);
  const url = d.approved ? await postReview(result, specs, { mode: ctx.mode, repo: `${ctx.github.owner}/${ctx.github.repo}`, pr }) : undefined;
  s.review = { verdict: result.review.verdict, blockers: result.blockers, url };
}

// ---------- 9. CI run + triage ----------
async function triage(ctx: Ctx, s: State) {
  const ci = getAdapters(ctx.mode).ci;
  let runId = ctx.runId;
  if (runId === undefined) {
    console.log(`▶ GitHub Actions${ctx.mode === 'mock' ? ' (mock)' : ''}: dispatching ${ctx.workflow} on qa/${ctx.key} with bug=${ctx.bug} …`);
    runId = (await ci.dispatch(ctx.workflow, `qa/${ctx.key}`, { bug: ctx.bug }, { wait: true })).runId!;
  }
  const meta = await ci.getRun(ctx.workflow, runId);
  if (meta.conclusion === 'success') { console.log(`✓ ${ctx.workflow} run ${runId} is green; nothing to triage`); return; }
  const r = await runAgent({
    stage: 'triage', runDir: ctx.runDir, systemPrompt: P.FAILURE_INVESTIGATOR, schema: C.Triage,
    prompt: `Investigate GitHub Actions workflow "${ctx.workflow}" run ${runId}. Story under test: ${ctx.key}.`,
    builtinTools: [], mcpServers: qaTools(ctx),
    autoAllow: ['mcp__qa-tools__ci_get_run', 'mcp__qa-tools__ci_test_report', 'mcp__qa-tools__ci_run_log', 'mcp__qa-tools__jira_get_issue', 'mcp__qa-tools__jira_search'],
    maxTurns: 25,
  });
  s.triage = r.output; track(s, 'triage', r);
  s.bugs = {};
  // One Jira bug per root cause, not per failing test.
  const groups = new Map<string, typeof r.output.findings>();
  for (const f of r.output.findings.filter((x) => x.classification === 'product-bug')) groups.set(f.rootCause, [...(groups.get(f.rootCause) ?? []), f]);
  for (const [cause, fs] of groups) {
    const draft = fs.find((f) => f.bugDraft)?.bugDraft;
    if (!draft) continue;
    const tests = fs.map((f) => `- ${f.test}`).join('\n');
    const description = `${draft.description}\n\nFailing tests (${fs.length}):\n${tests}\n\nGitHub Actions run: ${meta.url}`;
    const d = await gate(`Create 1 Jira bug (${ctx.mode}) for root cause "${cause}" (${fs.length} failing test(s)), linked to ${ctx.key}`,
      `${draft.summary}\n\n${description}\n\nEvidence:\n${fs.flatMap((f) => f.evidence).slice(0, 6).map((e) => `  > ${e}`).join('\n')}`);
    if (!d.approved) continue;
    const key = (await getAdapters(ctx.mode).jira.createBug({ summary: draft.summary, description, linkedStoryKey: ctx.key, labels: ['qa-agent', 'ci-triage'] })).key;
    for (const f of fs) s.bugs[f.test] = key;
  }
  write(storyPaths(ctx.key).triage, renderTriage(r.output, meta.url, s.bugs));
}

const IMPL: Record<Stage, (ctx: Ctx, s: State) => Promise<void>> = { story, plan, explore, generate, heal, report, publish, review, triage };

export async function runPipeline(ctx: Ctx, from: Stage = 'story', to: Stage = 'triage') {
  const s = loadState(ctx);
  for (const stage of STAGES.slice(STAGES.indexOf(from), STAGES.indexOf(to) + 1)) {
    console.log(`\n▶ ${stage}`);
    await IMPL[stage](ctx, s);
    saveState(ctx, s);
    console.log(`✓ ${stage}${s.costs[stage] ? ` ($${s.costs[stage]!.costUsd.toFixed(3)}, ${s.costs[stage]!.turns} turns)` : ''}`);
  }
  return s;
}
