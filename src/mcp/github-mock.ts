#!/usr/bin/env node
// Offline stand-in for the official GitHub MCP server (github/github-mcp-server).
// It exposes the same tool names and parameters the git-publisher agent uses in live mode
// (create_branch, push_files, create_pull_request), backed by a local bare repo.
// The agent prompt and the approval gate are therefore identical in mock and live mode.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { MOCK_DIR, load, save, nextKey } from './adapters/mock/state.js';

const REMOTE = join(MOCK_DIR, 'remote.git');

function git(args: string[], cwd?: string) {
  const r = spawnSync('git', ['-c', 'user.name=qa-agent', '-c', 'user.email=qa-agent@example.invalid', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

function ensureRemote() {
  if (existsSync(REMOTE)) return;
  mkdirSync(MOCK_DIR, { recursive: true });
  git(['init', '--bare', '-b', 'main', REMOTE]);
  const seed = mkdtempSync(join(tmpdir(), 'qa-seed-'));
  git(['clone', REMOTE, seed]);
  writeFileSync(join(seed, 'README.md'), '# mock remote for qa-agent-pipeline\n');
  git(['add', '.'], seed); git(['commit', '-m', 'init'], seed); git(['push', 'origin', 'main'], seed);
  rmSync(seed, { recursive: true, force: true });
}

function withClone<T>(branch: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'qa-clone-'));
  try { git(['clone', '-q', '--branch', branch, REMOTE, dir]); return fn(dir); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

const ok = (d: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(d, null, 2) }] });
const wrap = <A,>(fn: (a: A) => unknown) => async (a: A) => {
  try { ensureRemote(); return ok(await fn(a)); }
  catch (e) { return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] }; }
};
const repoArgs = { owner: z.string(), repo: z.string() };

const server = new McpServer({ name: 'github', version: '0.1.0-mock' });

server.registerTool('create_branch', {
  description: 'Create a new branch in a GitHub repository',
  inputSchema: { ...repoArgs, branch: z.string(), from_branch: z.string().optional() },
}, wrap(({ branch, from_branch }) => withClone(from_branch ?? 'main', (d) => {
  git(['checkout', '-b', branch], d); git(['push', '-q', 'origin', branch], d);
  return { ref: `refs/heads/${branch}`, sha: git(['rev-parse', 'HEAD'], d) };
})));

server.registerTool('push_files', {
  description: 'Push multiple files to a GitHub repository in a single commit',
  inputSchema: { ...repoArgs, branch: z.string(), message: z.string(), files: z.array(z.object({ path: z.string(), content: z.string() })).min(1) },
}, wrap(({ branch, message, files }) => withClone(branch, (d) => {
  for (const f of files) {
    const target = resolve(d, f.path);
    if (!target.startsWith(resolve(d) + '/')) throw new Error(`path escapes repo: ${f.path}`);
    mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, f.content);
  }
  git(['add', '-A'], d); git(['commit', '-q', '-m', message], d); git(['push', '-q', 'origin', branch], d);
  return { commit: git(['rev-parse', 'HEAD'], d), files: files.map((f) => f.path) };
})));

server.registerTool('create_pull_request', {
  description: 'Create a new pull request in a GitHub repository',
  inputSchema: { ...repoArgs, title: z.string(), head: z.string(), base: z.string(), body: z.string().optional(), draft: z.boolean().optional() },
}, wrap(({ owner, repo, title, head, base, body, draft }) => {
  const s = load() as any;
  const number = Number(nextKey(s, '', 1));
  s.prs = [...(s.prs ?? []), { number, title, head, base, body, draft: !!draft }];
  save(s);
  return { number, html_url: `mock://github/${owner}/${repo}/pull/${number}`, state: 'open' };
}));

await server.connect(new StdioServerTransport());
console.error(`github (mock) MCP server running, remote=${REMOTE}`);
