// Runs the system under test and the Playwright suite deterministically (no LLM involved).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { casesFromPlaywrightJson } from '../mcp/adapters/mock/actions.js';
import type { CiCase } from '../mcp/adapters/types.js';

export const PORT = Number(process.env.PORT ?? 3000);
export const BASE_URL = `http://localhost:${PORT}`;

export async function startApp(bug = ''): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['app/server.mjs'], { env: { ...process.env, PORT: String(PORT), BUG: bug }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${BASE_URL}/api/config`); if (r.ok) return child; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error(`demo app did not start on ${BASE_URL}`);
}

export interface SuiteResult { ok: boolean; cases: CiCase[]; junitPath: string; output: string }

/** Runs Playwright on `paths` against an app started with `bug`. Returns per-test results. */
export function runSuite(paths: string[], bug = '', extra: string[] = []): SuiteResult {
  const r = spawnSync('npx', ['playwright', 'test', ...paths, '--reporter=list,json,junit', ...extra], {
    env: { ...process.env, QA_INCLUDE_GENERATED: '1', BUG: bug, FORCE_COLOR: '0', PLAYWRIGHT_JSON_OUTPUT_NAME: '.pw-output/results.json', PLAYWRIGHT_JUNIT_OUTPUT_NAME: '.pw-output/junit.xml' },
    encoding: 'utf8', maxBuffer: 50 * 1024 * 1024,
  });
  let cases: CiCase[] = [];
  try { cases = casesFromPlaywrightJson(JSON.parse(readFileSync('.pw-output/results.json', 'utf8'))); } catch { /* crashed */ }
  return { ok: r.status === 0, cases, junitPath: '.pw-output/junit.xml', output: `${r.stdout}\n${r.stderr}`.slice(-20_000) };
}
