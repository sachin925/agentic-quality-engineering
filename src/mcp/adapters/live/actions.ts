// GitHub Actions via the REST API. Auth: GITHUB_TOKEN (fine-grained PAT with Actions read/write on the
// repo, or the workflow's own GITHUB_TOKEN). Test results come from the run's `pw-results` artifact,
// which .github/workflows/e2e.yml uploads (Playwright's JSON report).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CiAdapter, CiRun } from '../types.js';
import { http, requireEnv } from './http.js';
import { casesFromPlaywrightJson, summarize } from '../mock/actions.js';

const API = () => (process.env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/$/, '');
const repo = () => process.env.GITHUB_REPOSITORY ?? `${requireEnv('GITHUB_OWNER')}/${requireEnv('GITHUB_REPO')}`;
const headers = () => ({
  Authorization: `Bearer ${requireEnv('GITHUB_TOKEN')}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
});

const toRun = (workflow: string, r: any): CiRun => ({
  workflow, runId: r.id, runNumber: r.run_number, status: r.status, conclusion: r.conclusion, url: r.html_url,
  branch: r.head_branch, headSha: r.head_sha, createdAt: r.created_at, inputs: {},
});

async function latestRun(workflow: string, extra = ''): Promise<any | undefined> {
  const r = await http<any>(`${API()}/repos/${repo()}/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=1${extra}`, { headers: headers() });
  return r.workflow_runs?.[0];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const liveActions: CiAdapter = {
  async getRun(workflow, run) {
    if (run === 'latest') {
      const r = await latestRun(workflow);
      if (!r) throw new Error(`Workflow ${workflow} has no runs`);
      return toRun(workflow, r);
    }
    return toRun(workflow, await http<any>(`${API()}/repos/${repo()}/actions/runs/${run}`, { headers: headers() }));
  },

  async runLog(runId, opts = {}) {
    const jobs = await http<any>(`${API()}/repos/${repo()}/actions/runs/${runId}/jobs?per_page=50`, { headers: headers() });
    const parts: string[] = [];
    for (const j of jobs.jobs ?? []) {
      // 302 to a short-lived plain-text URL; fetch follows it.
      const text = await http<string>(`${API()}/repos/${repo()}/actions/jobs/${j.id}/logs`, { headers: headers(), expect: 'text' });
      parts.push(`##[job] ${j.name} (${j.conclusion})`, text.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, ''));
    }
    let lines = parts.join('\n').split('\n');
    if (opts.grep) { const re = new RegExp(opts.grep, 'i'); lines = lines.filter((l) => re.test(l)); }
    if (opts.tailLines) lines = lines.slice(-opts.tailLines);
    return lines.join('\n');
  },

  async testReport(runId) {
    const arts = await http<any>(`${API()}/repos/${repo()}/actions/runs/${runId}/artifacts`, { headers: headers() });
    const art = (arts.artifacts ?? []).find((a: any) => a.name === 'pw-results');
    if (!art) throw new Error(`Run ${runId} has no "pw-results" artifact (see .github/workflows/e2e.yml)`);
    const res = await fetch(art.archive_download_url, { headers: headers() });
    if (!res.ok) throw new Error(`artifact download -> ${res.status}`);
    const dir = mkdtempSync(join(tmpdir(), 'pw-results-'));
    writeFileSync(join(dir, 'a.zip'), Buffer.from(await res.arrayBuffer()));
    const unzip = spawnSync('unzip', ['-o', '-q', join(dir, 'a.zip'), '-d', dir]);
    if (unzip.status !== 0) throw new Error(`unzip failed: ${unzip.stderr}`);
    return summarize(casesFromPlaywrightJson(JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'))));
  },

  async dispatch(workflow, ref, inputs, opts = {}) {
    const since = new Date(Date.now() - 5_000).toISOString();
    await http(`${API()}/repos/${repo()}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, {
      method: 'POST', headers: headers(), body: JSON.stringify({ ref, inputs }), expect: 'text',
    });
    if (!opts.wait) return { dispatched: true };
    // The dispatch API returns no run id: find the run it created, then wait for it to complete.
    let run: any;
    for (let i = 0; i < 20 && !run; i++) {
      await sleep(3_000);
      const r = await latestRun(workflow, `&event=workflow_dispatch&branch=${encodeURIComponent(ref)}`);
      if (r && r.created_at >= since) run = r;
    }
    if (!run) throw new Error(`Dispatched ${workflow} on ${ref}, but no run appeared`);
    for (let i = 0; i < 120 && run.status !== 'completed'; i++) {
      await sleep(15_000);
      run = await http<any>(`${API()}/repos/${repo()}/actions/runs/${run.id}`, { headers: headers() });
    }
    return { dispatched: true, runId: run.id };
  },
};
