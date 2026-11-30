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

export interface JenkinsBuild {
  job: string;
  number: number;
  result: 'SUCCESS' | 'FAILURE' | 'UNSTABLE' | 'ABORTED' | null;
  url: string;
  timestamp: number;
  durationMs: number;
  params: Record<string, string>;
}

export interface JenkinsCase {
  name: string;
  className: string;
  status: 'PASSED' | 'FAILED' | 'SKIPPED' | 'FIXED' | 'REGRESSION';
  errorDetails?: string;
  errorStackTrace?: string;
  durationSec: number;
}

export interface JenkinsAdapter {
  getBuild(job: string, build: number | 'lastBuild'): Promise<JenkinsBuild>;
  consoleLog(job: string, build: number, opts?: { tailLines?: number; grep?: string }): Promise<string>;
  testReport(job: string, build: number): Promise<{ passCount: number; failCount: number; skipCount: number; cases: JenkinsCase[] }>;
  trigger(job: string, params: Record<string, string>): Promise<{ queued: true; build?: number }>;
}

export interface Adapters {
  mode: 'mock' | 'live';
  jira: JiraAdapter;
  xray: XrayAdapter;
  jenkins: JenkinsAdapter;
}
