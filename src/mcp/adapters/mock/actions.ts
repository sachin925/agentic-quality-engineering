// Mock GitHub Actions. It serves recorded runs from fixtures/github-actions and can also really "run"
// a workflow: dispatch() runs the Playwright suite locally with the given inputs and records the
// result as a new run. Stage 9 can then triage a genuine failure, not only canned ones.
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { CiAdapter, CiCase, CiReport, CiRun } from '../types.js';
import { MOCK_DIR } from './state.js';

const FIXTURES = join(process.cwd(), 'fixtures', 'github-actions');
const RUNS = join(MOCK_DIR, 'actions');

async function findRunDir(runId: number): Promise<string> {
  for (const root of [RUNS, FIXTURES]) {
    if (!existsSync(root)) continue;
    for (const wf of await readdir(root)) {
      const d = join(root, wf, String(runId));
      if (existsSync(join(d, 'run.json'))) return d;
    }
  }
  throw new Error(`No workflow run ${runId}`);
}

async function runIds(workflow: string): Promise<number[]> {
  const ids: number[] = [];
  for (const root of [RUNS, FIXTURES]) {
    const d = join(root, workflow);
    if (!existsSync(d)) continue;
    for (const x of await readdir(d)) if (/^\d+$/.test(x)) ids.push(Number(x));
  }
  return ids.sort((a, b) => a - b);
}

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

/** Flattens Playwright's JSON reporter output into per-test CI cases. */
export function casesFromPlaywrightJson(report: any): CiCase[] {
  const out: CiCase[] = [];
  const walk = (suite: any, file: string) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const results = t.results ?? [];
        const firstErr = results.find((r: any) => r.status !== 'passed')?.error?.message;
        const status: CiCase['status'] =
          t.status === 'skipped' ? 'SKIPPED' : t.status === 'flaky' ? 'FLAKY' : t.status === 'expected' ? 'PASSED' : 'FAILED';
        out.push({
          name: spec.title,
          className: file.replace(/\.spec\.ts$/, ''),
          status,
          durationSec: (results.at(-1)?.duration ?? 0) / 1000,
          errorDetails: firstErr ? stripAnsi(firstErr).slice(0, 2000) : undefined,
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s, s.file ?? file);
  };
  for (const s of report.suites ?? []) walk(s, s.file ?? s.title);
  return out;
}

export function summarize(cases: CiCase[]): CiReport {
  return {
    passCount: cases.filter((c) => c.status === 'PASSED').length,
    failCount: cases.filter((c) => c.status === 'FAILED').length,
    skipCount: cases.filter((c) => c.status === 'SKIPPED').length,
    flakyCount: cases.filter((c) => c.status === 'FLAKY').length,
    cases,
  };
}

export const mockActions: CiAdapter = {
  async getRun(workflow, run) {
    const id = run === 'latest' ? (await runIds(workflow)).at(-1) : run;
    if (id === undefined) throw new Error(`Workflow ${workflow} has no runs`);
    return JSON.parse(await readFile(join(await findRunDir(id), 'run.json'), 'utf8')) as CiRun;
  },
  async runLog(runId, opts = {}) {
    let lines = (await readFile(join(await findRunDir(runId), 'log.txt'), 'utf8')).split('\n');
    if (opts.grep) {
      const re = new RegExp(opts.grep, 'i');
      lines = lines.filter((l) => re.test(l));
    }
    if (opts.tailLines) lines = lines.slice(-opts.tailLines);
    return lines.join('\n');
  },
  async testReport(runId) {
    return JSON.parse(await readFile(join(await findRunDir(runId), 'testReport.json'), 'utf8')) as CiReport;
  },
  async dispatch(workflow, ref, inputs) {
    const id = ((await runIds(workflow)).at(-1) ?? 0) + 1;
    const d = join(RUNS, workflow, String(id));
    await mkdir(d, { recursive: true });
    const started = new Date().toISOString();
    const grep = inputs.grep ? ['--grep', inputs.grep] : [];
    const res = spawnSync('npx', ['playwright', 'test', '--retries=1', ...grep], {
      env: { ...process.env, QA_INCLUDE_GENERATED: '1', BUG: inputs.bug ?? '', CI: '1', FORCE_COLOR: '0' },
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
    });
    const log = [
      `##[group]Run npx playwright test (mock GitHub Actions: ${workflow} on ${ref})`,
      `BUG=${inputs.bug ?? ''}`,
      '##[endgroup]',
      res.stdout,
      res.stderr,
      res.status === 0 ? '' : `##[error]Process completed with exit code ${res.status}.`,
    ].join('\n');
    let cases: CiCase[] = [];
    try {
      cases = casesFromPlaywrightJson(JSON.parse(await readFile('.pw-output/results.json', 'utf8')));
    } catch {
      /* suite crashed before reporting; the log has the reason */
    }
    const run: CiRun = {
      workflow, runId: id, runNumber: id, status: 'completed', conclusion: res.status === 0 ? 'success' : 'failure',
      url: `mock://github/actions/runs/${id}`, branch: ref, headSha: 'mock', createdAt: started, inputs,
    };
    await writeFile(join(d, 'run.json'), JSON.stringify(run, null, 2));
    await writeFile(join(d, 'log.txt'), log);
    await writeFile(join(d, 'testReport.json'), JSON.stringify(summarize(cases), null, 2));
    return { dispatched: true, runId: id };
  },
};
