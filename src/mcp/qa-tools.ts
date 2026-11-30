#!/usr/bin/env node
// "qa-tools" MCP server: Jira, Xray and Jenkins behind one tool surface.
// QA_MODE=mock (default) uses fixtures + a local JSON store; QA_MODE=live calls the real APIs.
// It runs over stdio, so the pipeline, Claude Code (.mcp.json) or any MCP client can use it.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { getAdapters } from './adapters/index.js';

const a = getAdapters();
const server = new McpServer({ name: 'qa-tools', version: '0.1.0' });

const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] });
const wrap = <A,>(fn: (args: A) => Promise<unknown>) => async (args: A) => {
  try { return ok(await fn(args)); }
  catch (e) { return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] }; }
};

server.registerTool('jira_get_issue', {
  description: 'Read a Jira issue (story or bug): summary, plain-text description with acceptance criteria, status, labels.',
  inputSchema: { key: z.string().describe('Issue key, e.g. DEMO-101') },
  annotations: { readOnlyHint: true },
}, wrap(({ key }) => a.jira.getIssue(key)));

server.registerTool('jira_search', {
  description: 'Search Jira with JQL. Returns key, summary, status.',
  inputSchema: { jql: z.string(), max: z.number().int().min(1).max(50).optional() },
  annotations: { readOnlyHint: true },
}, wrap(({ jql, max }) => a.jira.search(jql, max)));

server.registerTool('jira_create_bug', {
  description: 'Create a Bug in Jira, optionally linked to the story it violates. WRITE ACTION: requires human approval.',
  inputSchema: {
    summary: z.string().max(200), description: z.string(),
    linkedStoryKey: z.string().optional(), labels: z.array(z.string()).optional(),
  },
  annotations: { destructiveHint: false, readOnlyHint: false },
}, wrap((args) => a.jira.createBug(args)));

server.registerTool('xray_create_tests', {
  description: 'Create Manual tests in Xray with steps and link each one to the story. WRITE ACTION: requires human approval.',
  inputSchema: {
    storyKey: z.string(),
    tests: z.array(z.object({
      summary: z.string(),
      steps: z.array(z.object({ action: z.string(), data: z.string(), result: z.string() })).min(1),
      labels: z.array(z.string()).optional(),
    })).min(1),
  },
  annotations: { readOnlyHint: false },
}, wrap(({ storyKey, tests }) => a.xray.createTests(storyKey, tests)));

server.registerTool('xray_import_results', {
  description: 'Import a JUnit XML results file into Xray as a Test Execution.',
  inputSchema: { junitPath: z.string(), storyKey: z.string().optional(), testPlanKey: z.string().optional() },
  annotations: { readOnlyHint: false },
}, wrap(async ({ junitPath, storyKey, testPlanKey }) => a.xray.importJunit(await readFile(junitPath, 'utf8'), { storyKey, testPlanKey })));

server.registerTool('jenkins_get_build', {
  description: 'Build metadata: result, url, timestamp, parameters. Use build "lastBuild" for the latest.',
  inputSchema: { job: z.string(), build: z.union([z.number().int(), z.literal('lastBuild')]) },
  annotations: { readOnlyHint: true },
}, wrap(({ job, build }) => a.jenkins.getBuild(job, build)));

server.registerTool('jenkins_console_log', {
  description: 'Console log of a build. Use grep (regex) and/or tailLines; full logs can be huge.',
  inputSchema: { job: z.string(), build: z.number().int(), grep: z.string().optional(), tailLines: z.number().int().max(2000).optional() },
  annotations: { readOnlyHint: true },
}, wrap(({ job, build, grep, tailLines }) => a.jenkins.consoleLog(job, build, { grep, tailLines })));

server.registerTool('jenkins_test_report', {
  description: 'JUnit test report of a build: counts plus each case with status and error details. FIXED = failed then passed on retry.',
  inputSchema: { job: z.string(), build: z.number().int() },
  annotations: { readOnlyHint: true },
}, wrap(({ job, build }) => a.jenkins.testReport(job, build)));

server.registerTool('jenkins_trigger', {
  description: 'Trigger a parameterised build (e.g. BUG, BRANCH, GREP).',
  inputSchema: { job: z.string(), params: z.record(z.string(), z.string()) },
  annotations: { readOnlyHint: false },
}, wrap(({ job, params }) => a.jenkins.trigger(job, params)));

await server.connect(new StdioServerTransport());
console.error(`qa-tools MCP server running (mode=${a.mode})`);
