// Code review of test-script pull requests.
// Deterministic first (spec-lint + assertion-guard, with exact lines), then the code-reviewer agent
// for the judgement calls. The agent never approves: reviews are posted as COMMENT, and a blocker
// makes the CLI exit non-zero so the check goes red.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import * as C from '../contracts.js';
import { CODE_REVIEWER } from '../agents/prompts.js';
import { runAgent, type StageRun } from './agent.js';
import { lintSpec, type LintFinding } from '../../scripts/spec-lint.js';
import { compare } from '../../scripts/assertion-guard.js';
import { load, save } from '../mcp/adapters/mock/state.js';

export interface DiffSource {
  /** Extra args before the git subcommand, e.g. ['--git-dir', '.qa-mock/remote.git'] for the mock remote. */
  gitArgs?: string[];
  base: string;
  head: string;
}

export interface ChangedSpec { path: string; before: string; after: string; patch: string; added: Set<number> }

function git(src: DiffSource, args: string[], allowFail = false): string {
  const r = spawnSync('git', [...(src.gitArgs ?? []), ...args], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.status === 0 ? r.stdout : '';
}

/** New-file line numbers added by a unified diff (the only lines GitHub accepts inline comments on). */
export function addedLines(patch: string): Set<number> {
  const out = new Set<number>();
  let line = 0;
  for (const l of patch.split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { line = Number(h[1]); continue; }
    if (!line || l.startsWith('---') || l.startsWith('+++')) continue;
    if (l.startsWith('+')) { out.add(line); line++; }
    else if (l.startsWith('-')) continue;
    else line++;
  }
  return out;
}

export function changedSpecs(src: DiffSource): ChangedSpec[] {
  const mergeBase = git(src, ['merge-base', src.base, src.head]).trim();
  return git(src, ['diff', '--name-only', '--diff-filter=AM', mergeBase, src.head, '--', 'tests'])
    .split('\n').filter((f) => f.endsWith('.spec.ts'))
    .map((path) => {
      const patch = git(src, ['diff', '-U3', mergeBase, src.head, '--', path]);
      return { path, before: git(src, ['show', `${mergeBase}:${path}`], true), after: git(src, ['show', `${src.head}:${path}`]), patch, added: addedLines(patch) };
    });
}

export interface ReviewResult {
  review: C.CodeReview;
  deterministic: LintFinding[];
  run?: StageRun<C.CodeReview>;
  blockers: number;
}

export async function reviewSpecs(specs: ChangedSpec[], opts: { runDir: string; storyKey?: string }): Promise<ReviewResult> {
  const deterministic: LintFinding[] = specs.flatMap((s) => [
    ...lintSpec(s.path, s.after),
    ...compare(s.before, s.after, s.path).map((g) => ({
      file: s.path, line: lineOfTest(s.after, g.test), rule: `GUARD_${g.rule}`, severity: 'blocker' as const,
      message: `assertion-guard: ${g.detail}. This change weakens what "${g.test}" proves.`,
    })),
  ]);
  if (!specs.length) {
    return { review: { verdict: 'looks-good', summary: 'No Playwright specs changed.', acCoverage: [], comments: [] }, deterministic, blockers: 0 };
  }

  const story = opts.storyKey && existsSync(`user-stories/${opts.storyKey}.md`) ? readFileSync(`user-stories/${opts.storyKey}.md`, 'utf8') : '';
  const patches = specs.map((s) => `### ${s.path}${s.before ? '' : ' (new file)'}\n\`\`\`diff\n${s.patch}\n\`\`\``).join('\n\n').slice(0, 80_000);
  const run = await runAgent({
    stage: 'review', runDir: opts.runDir, systemPrompt: CODE_REVIEWER, schema: C.CodeReview,
    prompt: `${story ? `Story and acceptance criteria:\n${story}\n\n` : 'No story file found: judge each test against its own title and the plan in specs/ if present.\n\n'}` +
      `Deterministic findings (already posted, do not repeat):\n${deterministic.map((d) => `- ${d.file}:${d.line} ${d.severity} ${d.rule}: ${d.message}`).join('\n') || '- none'}\n\n` +
      `Changed specs:\n${patches}`,
    builtinTools: ['Read', 'Glob', 'Grep'], autoAllow: [],
    policy: { readableDirs: ['tests', 'specs', 'user-stories'] },
    effort: 'high', maxTurns: 20,
  });
  const review = run.output;
  const blockers = deterministic.filter((d) => d.severity === 'blocker').length + review.comments.filter((c) => c.severity === 'blocker').length;
  return { review, deterministic, run, blockers };
}

function lineOfTest(source: string, title: string): number {
  const name = title.split(' › ').at(-1)!;
  const i = source.split('\n').findIndex((l) => l.includes(name.slice(0, 40)));
  return i >= 0 ? i + 1 : 1;
}

const ICON: Record<string, string> = { blocker: '🛑', major: '🟠', minor: '🟡', nit: '⚪' };

export function renderReview(r: ReviewResult): string {
  const rows = [
    ...r.deterministic.map((d) => ({ sev: d.severity, where: `${d.file}:${d.line}`, what: d.rule, msg: d.message, by: 'tool' })),
    ...r.review.comments.map((c) => ({ sev: c.severity, where: `${c.file}:${c.line}`, what: c.category, msg: c.message, by: 'agent' })),
  ].sort((a, b) => ['blocker', 'major', 'minor', 'nit'].indexOf(a.sev) - ['blocker', 'major', 'minor', 'nit'].indexOf(b.sev));
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return `## 🤖 Test-script review (advisory)

**Verdict: ${r.review.verdict}**${r.blockers ? ` · ${r.blockers} blocker(s)` : ''}

${r.review.summary}

${r.review.acCoverage.length ? `### Acceptance-criteria coverage
| AC | Tests | Assessment | Note |
|---|---|---|---|
${r.review.acCoverage.map((a) => `| ${a.ac} | ${a.tests.join(', ') || '–'} | ${a.assessment} | ${esc(a.note)} |`).join('\n')}
` : ''}
### Findings
${rows.length ? `| | Where | Rule / category | Finding | Source |
|---|---|---|---|---|
${rows.map((x) => `| ${ICON[x.sev]} ${x.sev} | \`${x.where}\` | ${x.what} | ${esc(x.msg)} | ${x.by} |`).join('\n')}` : '_No findings._'}

<sub>Deterministic checks: spec-lint, assertion-guard. Judgement: code-reviewer agent. This review cannot approve or merge; a human decides.${r.run ? ` Cost ≈ $${r.run.costUsd.toFixed(3)}.` : ''}</sub>
`;
}

/** Posts the review. Mock: stored with the mock PR. Live: GitHub REST, event COMMENT, inline where GitHub allows. */
export async function postReview(r: ReviewResult, specs: ChangedSpec[], target: { mode: 'mock' | 'live'; repo: string; pr: number }) {
  const body = renderReview(r);
  if (target.mode === 'mock') {
    const s = load() as any;
    s.reviews = [...(s.reviews ?? []), { pr: target.pr, body, at: new Date().toISOString() }];
    save(s);
    return `mock://github/${target.repo}/pull/${target.pr}#review`;
  }
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is required to post a review');
  const added = new Map(specs.map((s) => [s.path, s.added]));
  const inline = r.review.comments
    .filter((c) => added.get(c.file)?.has(c.line))
    .map((c) => ({
      path: c.file, line: c.line, side: 'RIGHT',
      body: `${ICON[c.severity]} **${c.severity}** · ${c.category}\n\n${c.message}${c.suggestion ? `\n\n\`\`\`suggestion\n${c.suggestion}\n\`\`\`` : ''}`,
    }));
  const res = await fetch(`${process.env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${target.repo}/pulls/${target.pr}/reviews`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body, event: 'COMMENT', comments: inline }),
  });
  if (!res.ok) throw new Error(`posting review -> ${res.status}: ${(await res.text()).slice(0, 400)}`);
  return ((await res.json()) as any).html_url as string;
}
