// One interface per external system. Mock and live adapters both implement these, so the
// agents and the MCP tool layer never know which one they're talking to.

export interface JiraIssue {
  key: string;
  summary: string;
  description: string; // plain text (ADF is flattened by the live adapter)
  status: string;
  labels: string[];
  issueType: string;
}

export interface BugInput {
  summary: string;
  description: string;
  linkedStoryKey?: string;
  labels?: string[];
}

export interface JiraAdapter {
  getIssue(key: string): Promise<JiraIssue>;
  search(jql: string, max?: number): Promise<Pick<JiraIssue, 'key' | 'summary' | 'status'>[]>;
  createBug(input: BugInput): Promise<{ key: string; url: string }>;
}

export interface XrayTestInput {
  summary: string;
  steps: { action: string; data: string; result: string }[];
  labels?: string[];
}

export interface XrayAdapter {
  createTests(storyKey: string, tests: XrayTestInput[]): Promise<{ key: string; summary: string }[]>;
  importJunit(junitXml: string, opts: { storyKey?: string; testPlanKey?: string }): Promise<{ executionKey: string }>;
}

/** A GitHub Actions workflow run. */
export interface CiRun {
  workflow: string; // workflow file name, e.g. e2e.yml
  runId: number;
  runNumber: number;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: 'success' | 'failure' | 'cancelled' | 'skipped' | 'timed_out' | null;
  url: string;
  branch: string;
  headSha: string;
  createdAt: string;
  inputs: Record<string, string>;
}

export interface CiCase {
  name: string;
  className: string;
  /** FLAKY = failed, then passed on a retry within the same run. */
  status: 'PASSED' | 'FAILED' | 'SKIPPED' | 'FLAKY';
  errorDetails?: string;
  durationSec: number;
}

export interface CiReport { passCount: number; failCount: number; skipCount: number; flakyCount: number; cases: CiCase[] }

export interface CiAdapter {
  getRun(workflow: string, run: number | 'latest'): Promise<CiRun>;
  /** Logs of every job in the run, optionally filtered. */
  runLog(runId: number, opts?: { tailLines?: number; grep?: string }): Promise<string>;
  /** Per-test results, from the run's Playwright JSON artifact. */
  testReport(runId: number): Promise<CiReport>;
  /** workflow_dispatch. Waits for the run to finish when `wait` is set and returns its id. */
  dispatch(workflow: string, ref: string, inputs: Record<string, string>, opts?: { wait?: boolean }): Promise<{ dispatched: true; runId?: number }>;
}

export interface Adapters {
  mode: 'mock' | 'live';
  jira: JiraAdapter;
  xray: XrayAdapter;
  ci: CiAdapter;
}
