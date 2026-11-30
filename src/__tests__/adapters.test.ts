import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.QA_MOCK_DIR = mkdtempSync(join(tmpdir(), 'qa-mock-test-'));
let A: typeof import('../mcp/adapters/index.js');
before(async () => { A = await import('../mcp/adapters/index.js'); });

test('mock Jira reads fixture stories', async () => {
  const i = await A.getAdapters('mock').jira.getIssue('DEMO-101');
  assert.match(i.description, /8\.25%/);
  await assert.rejects(A.getAdapters('mock').jira.getIssue('NOPE-1'));
});

test('mock Xray creates sequential keys and is idempotent per story+summary', async () => {
  const x = A.getAdapters('mock').xray;
  const step = [{ action: 'a', data: '', result: 'b' }];
  const first = await x.createTests('DEMO-101', [{ summary: 'one', steps: step }, { summary: 'two', steps: step }]);
  assert.deepEqual(first.map((t) => t.key), ['DEMO-T10', 'DEMO-T11']);
  const again = await x.createTests('DEMO-101', [{ summary: 'two', steps: step }]);
  assert.equal(again[0]!.key, 'DEMO-T11');
});

test('mock Xray imports JUnit and counts failures', async () => {
  const xml = '<testsuites><testsuite><testcase name="a @DEMO-T10"/><testcase name="b"><failure message="x"/></testcase></testsuite></testsuites>';
  const { executionKey } = await A.getAdapters('mock').xray.importJunit(xml, { storyKey: 'DEMO-101' });
  assert.equal(executionKey, 'DEMO-EX1');
});

test('mock Jenkins serves the recorded build with all four failure kinds', async () => {
  const j = A.getAdapters('mock').jenkins;
  const b = await j.getBuild('demo-shop-e2e', 'lastBuild');
  assert.equal(b.number, 57);
  const r = await j.testReport('demo-shop-e2e', 57);
  assert.deepEqual(r.cases.map((c) => c.status).sort(), ['FAILED', 'FAILED', 'FAILED', 'FIXED', 'PASSED']);
  assert.match(await j.consoleLog('demo-shop-e2e', 57, { grep: 'CONNECTION_REFUSED|ECONNREFUSED' }), /ERR_CONNECTION_REFUSED/);
});

test('live mode refuses to run without credentials', async () => {
  for (const k of ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN']) delete process.env[k];
  await assert.rejects(A.getAdapters('live').jira.getIssue('X-1'), /Missing env var JIRA_BASE_URL/);
});

test('ADF descriptions flatten to readable text', async () => {
  const { adfToText } = await import('../mcp/adapters/live/jira.js');
  const adf = { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Acceptance criteria:' }] },
    { type: 'orderedList', content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tax is 8.25%' }] }] },
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Total shown' }] }] },
    ] },
  ] };
  assert.equal(adfToText(adf).trim(), 'Acceptance criteria:\n1. Tax is 8.25%\n2. Total shown');
});
