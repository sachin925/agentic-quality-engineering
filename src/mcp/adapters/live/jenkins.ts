// Jenkins JSON API. Auth: username + API token (user > Configure > API Token). With an API token,
// Jenkins does not require a CSRF crumb for POSTs.
import type { JenkinsAdapter, JenkinsCase } from '../types.js';
import { basic, http, requireEnv } from './http.js';

const base = () => requireEnv('JENKINS_URL').replace(/\/$/, '');
const headers = () => ({ Authorization: basic(requireEnv('JENKINS_USER'), requireEnv('JENKINS_API_TOKEN')) });
const jobPath = (job: string) => job.split('/').map((j) => `job/${encodeURIComponent(j)}`).join('/');

export const liveJenkins: JenkinsAdapter = {
  async getBuild(job, build) {
    const b = await http<any>(`${base()}/${jobPath(job)}/${build}/api/json?tree=number,result,url,timestamp,duration,actions[parameters[name,value]]`, { headers: headers() });
    const params: Record<string, string> = {};
    for (const a of b.actions ?? []) for (const p of a?.parameters ?? []) params[p.name] = String(p.value);
    return { job, number: b.number, result: b.result, url: b.url, timestamp: b.timestamp, durationMs: b.duration, params };
  },
  async consoleLog(job, build, opts = {}) {
    let lines = (await http<string>(`${base()}/${jobPath(job)}/${build}/consoleText`, { headers: headers(), expect: 'text' })).split('\n');
    if (opts.grep) { const re = new RegExp(opts.grep, 'i'); lines = lines.filter((l) => re.test(l)); }
    if (opts.tailLines) lines = lines.slice(-opts.tailLines);
    return lines.join('\n');
  },
  async testReport(job, build) {
    const r = await http<any>(`${base()}/${jobPath(job)}/${build}/testReport/api/json`, { headers: headers() });
    const cases: JenkinsCase[] = (r.suites ?? []).flatMap((s: any) => (s.cases ?? []).map((c: any) => ({
      name: c.name, className: c.className, status: c.status, durationSec: c.duration,
      errorDetails: c.errorDetails ?? undefined, errorStackTrace: c.errorStackTrace?.slice(0, 4000) ?? undefined,
    })));
    return { passCount: r.passCount, failCount: r.failCount, skipCount: r.skipCount, cases };
  },
  async trigger(job, params) {
    await http(`${base()}/${jobPath(job)}/buildWithParameters?${new URLSearchParams(params)}`, { method: 'POST', headers: headers(), expect: 'text' });
    return { queued: true };
  },
};
