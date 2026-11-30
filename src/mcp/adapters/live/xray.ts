// Xray Cloud. Auth: API key client id/secret (Jira > Apps > Xray > API Keys) exchanged for a bearer token.
// Docs: https://docs.getxray.app/display/XRAYCLOUD/REST+API  (GraphQL for test creation, REST v2 for result import)
import type { XrayAdapter } from '../types.js';
import { basic, http, requireEnv } from './http.js';

const XRAY = () => (process.env.XRAY_BASE_URL ?? 'https://xray.cloud.getxray.app').replace(/\/$/, '');
let token: { value: string; at: number } | undefined;

async function auth(): Promise<string> {
  if (token && Date.now() - token.at < 20 * 60_000) return token.value;
  const value = await http<string>(`${XRAY()}/api/v2/authenticate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: requireEnv('XRAY_CLIENT_ID'), client_secret: requireEnv('XRAY_CLIENT_SECRET') }),
  });
  token = { value, at: Date.now() };
  return value;
}

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const r = await http<any>(`${XRAY()}/api/v2/graphql`, {
    method: 'POST', headers: { Authorization: `Bearer ${await auth()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (r.errors?.length) throw new Error(`Xray GraphQL: ${JSON.stringify(r.errors).slice(0, 500)}`);
  return r.data as T;
}

const CREATE_TEST = `mutation ($steps: [CreateStepInput], $jira: JSON!) {
  createTest(testType: { name: "Manual" }, steps: $steps, jira: $jira) { test { issueId jira(fields: ["key"]) } warnings }
}`;

export const liveXray: XrayAdapter = {
  async createTests(storyKey, tests) {
    const project = requireEnv('JIRA_PROJECT_KEY');
    const out: { key: string; summary: string }[] = [];
    for (const t of tests) {
      const data = await gql<any>(CREATE_TEST, {
        steps: t.steps.map((s) => ({ action: s.action, data: s.data, result: s.result })),
        jira: { fields: { summary: t.summary, project: { key: project }, labels: t.labels ?? ['qa-agent'] } },
      });
      const key = data.createTest.test.jira.key as string;
      // "Test" is Xray's default link type between a Test and the requirement it covers.
      await linkToStory(key, storyKey);
      out.push({ key, summary: t.summary });
    }
    return out;
  },
  async importJunit(xml, opts) {
    const qs = new URLSearchParams({ projectKey: requireEnv('JIRA_PROJECT_KEY') });
    if (opts.testPlanKey) qs.set('testPlanKey', opts.testPlanKey);
    const r = await http<any>(`${XRAY()}/api/v2/import/execution/junit?${qs}`, {
      method: 'POST', headers: { Authorization: `Bearer ${await auth()}`, 'Content-Type': 'text/xml' }, body: xml,
    });
    return { executionKey: r.key };
  },
};

async function linkToStory(testKey: string, storyKey: string) {
  const base = requireEnv('JIRA_BASE_URL').replace(/\/$/, '');
  await http(`${base}/rest/api/3/issueLink`, {
    method: 'POST',
    headers: { Authorization: basic(requireEnv('JIRA_EMAIL'), requireEnv('JIRA_API_TOKEN')), 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: { name: process.env.XRAY_TEST_LINK_TYPE ?? 'Test' }, inwardIssue: { key: storyKey }, outwardIssue: { key: testKey } }),
    expect: 'text',
  });
}
