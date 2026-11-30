// Mock Jenkins. It serves recorded builds from fixtures/jenkins and can also really "run" a build:
// trigger() runs the Playwright suite locally with the given params and records the result as a
// new build. Stage 8 can then triage a genuine failure, not only canned ones.
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { JenkinsAdapter, JenkinsBuild, JenkinsCase } from '../types.js';
import { MOCK_DIR } from './state.js';

const FIXTURES = join(process.cwd(), 'fixtures', 'jenkins');
const RUNS = join(MOCK_DIR, 'jenkins');

async function dirFor(job: string, build: number) {
  for (const root of [RUNS, FIXTURES]) {
    const d = join(root, job, String(build));
    if (existsSync(d)) return d;
  }
  throw new Error(`No build ${job}#${build}`);
}

async function buildNumbers(job: string) {
  const nums: number[] = [];
  for (const root of [RUNS, FIXTURES]) {
    if (!existsSync(join(root, job))) continue;
    for (const d of await readdir(join(root, job))) if (/^\d+$/.test(d)) nums.push(Number(d));
  }
  return nums.sort((a, b) => a - b);
}

/** Flattens Playwright's JSON reporter output into Jenkins-style test cases. */
export function casesFromPlaywrightJson(report: any): JenkinsCase[] {
  const out: JenkinsCase[] = [];
  const walk = (suite: any, prefix: string) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const results = t.results ?? [];
        const last = results.at(-1);
        const firstErr = results.find((r: any) => r.status !== 'passed')?.error?.message;
        const status: JenkinsCase['status'] =
          t.status === 'skipped' ? 'SKIPPED' : t.status === 'flaky' ? 'FIXED' : t.status === 'expected' ? 'PASSED' : 'FAILED';
        out.push({
          name: spec.title,
          className: prefix.replace(/\.spec\.ts$/, ''),
          status,
          durationSec: (last?.duration ?? 0) / 1000,
          errorDetails: firstErr ? stripAnsi(firstErr).slice(0, 2000) : undefined,
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s, s.file ?? prefix);
  };
  for (const s of report.suites ?? []) walk(s, s.file ?? s.title);
  return out;
}
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

export const mockJenkins: JenkinsAdapter = {
  async getBuild(job, build) {
    const n = build === 'lastBuild' ? (await buildNumbers(job)).at(-1) : build;
    if (n === undefined) throw new Error(`Job ${job} has no builds`);
    return JSON.parse(await readFile(join(await dirFor(job, n), 'build.json'), 'utf8')) as JenkinsBuild;
  },
  async consoleLog(job, build, opts = {}) {
    let lines = (await readFile(join(await dirFor(job, build), 'console.txt'), 'utf8')).split('\n');
    if (opts.grep) {
      const re = new RegExp(opts.grep, 'i');
      lines = lines.filter((l) => re.test(l));
    }
    if (opts.tailLines) lines = lines.slice(-opts.tailLines);
    return lines.join('\n');
  },
  async testReport(job, build) {
    return JSON.parse(await readFile(join(await dirFor(job, build), 'testReport.json'), 'utf8'));
  },
  async trigger(job, params) {
    const n = ((await buildNumbers(job)).at(-1) ?? 0) + 1;
    const d = join(RUNS, job, String(n));
    await mkdir(d, { recursive: true });
    const started = Date.now();
    const grep = params.GREP ? ['--grep', params.GREP] : [];
    const res = spawnSync('npx', ['playwright', 'test', '--retries=1', ...grep], {
      env: { ...process.env, BUG: params.BUG ?? '', CI: '1', FORCE_COLOR: '0' },
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
    });
    const console = `Started by qa-agents (mock Jenkins)\n+ BUG=${params.BUG ?? ''} npx playwright test\n${res.stdout}\n${res.stderr}\nFinished: ${res.status === 0 ? 'SUCCESS' : 'UNSTABLE'}`;
    let cases: JenkinsCase[] = [];
    try {
      cases = casesFromPlaywrightJson(JSON.parse(await readFile('.pw-output/results.json', 'utf8')));
    } catch { /* suite crashed before reporting; console log has the reason */ }
    const build: JenkinsBuild = {
      job, number: n, result: res.status === 0 ? 'SUCCESS' : 'UNSTABLE', url: `mock://jenkins/job/${job}/${n}/`,
      timestamp: started, durationMs: Date.now() - started, params,
    };
    const report = {
      passCount: cases.filter((c) => c.status === 'PASSED' || c.status === 'FIXED').length,
      failCount: cases.filter((c) => c.status === 'FAILED').length,
      skipCount: cases.filter((c) => c.status === 'SKIPPED').length,
      cases,
    };
    await writeFile(join(d, 'build.json'), JSON.stringify(build, null, 2));
    await writeFile(join(d, 'console.txt'), console);
    await writeFile(join(d, 'testReport.json'), JSON.stringify(report, null, 2));
    return { queued: true, build: n };
  },
};
