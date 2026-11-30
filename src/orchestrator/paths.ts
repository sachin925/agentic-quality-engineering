import { join, resolve } from 'node:path';

export const ROOT = resolve(process.cwd());
export const storyPaths = (key: string) => ({
  story: join('user-stories', `${key}.md`),
  plan: join('specs', `${key}-test-plan.md`),
  testsDir: join('tests', key),
  resultsDir: join('test-results', key),
  exploration: join('test-results', key, 'exploration'),
  report: join('test-results', key, 'report.md'),
  triage: join('test-results', key, 'triage.md'),
});
export const runDir = (runId: string) => join('runs', runId);
