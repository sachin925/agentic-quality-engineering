// The agent files in .claude/agents/ decide what each agent may touch, so they are tested like code:
// a careless edit that widens an agent's access must fail CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listAgents, loadAgent, parseAgentFile, AGENTS_DIR } from '../agents/load.js';

const vars = { testsDir: 'tests/DEMO-1' };
const all = () => listAgents().map((n) => loadAgent(n, vars));
const toolsOf = (name: string) => (/^tools: (.*)$/m.exec(readFileSync(join(AGENTS_DIR, `${name}.md`), 'utf8'))?.[1] ?? '').split(',').map((t) => t.trim()).filter(Boolean);

test('all nine agents load, one per pipeline stage', () => {
  const agents = all();
  assert.deepEqual(agents.map((a) => a.stage).sort(), ['explore', 'generate', 'heal', 'plan', 'publish', 'report', 'review', 'story', 'triage']);
  for (const a of agents) assert.match(a.systemPrompt, /^You are part of an automated QA pipeline[\s\S]*Role: /, a.name);
});

test('MCP tools in `tools` match the servers in `pipeline.mcp`, and auto-allowed tools are declared tools', () => {
  for (const a of all()) {
    const tools = toolsOf(a.name);
    const servers = new Set(tools.filter((t) => t.startsWith('mcp__')).map((t) => t.split('__')[1]));
    assert.deepEqual([...servers].sort(), [...a.mcp].sort(), `${a.name}: tools vs pipeline.mcp`);
    for (const t of a.autoAllow) assert.ok(tools.includes(t), `${a.name}: autoAllow ${t} is not in tools`);
  }
});

test('least privilege: only automation-engineer can write; reviewer and healer can only read tests', () => {
  const by = Object.fromEntries(all().map((a) => [a.name, a]));
  for (const a of all()) {
    const writes = a.builtinTools.some((t) => ['Write', 'Edit', 'MultiEdit'].includes(t));
    assert.equal(writes, a.name === 'automation-engineer', `${a.name} write access`);
    if (writes) assert.deepEqual(a.policy.writableDirs, ['tests/DEMO-1']);
    if (a.builtinTools.includes('Bash')) assert.ok(a.policy.bashPrefixes?.length, `${a.name}: Bash without a command allowlist`);
  }
  assert.deepEqual(by['healer']!.policy.readableDirs, ['tests']);
  assert.deepEqual(by['code-reviewer']!.policy.readableDirs, ['tests', 'specs', 'user-stories']);
  assert.ok(!by['code-reviewer']!.builtinTools.includes('Bash'));
  assert.ok(!by['healer']!.autoAllow.includes('Read'), 'healer reads must go through the policy hook');
  assert.ok(!by['git-publisher']!.autoAllow.some((t) => t.startsWith('mcp__github')), 'GitHub writes must hit the gates');
});

test('placeholders must be filled for the run', () => {
  assert.throws(() => loadAgent('healer', {}), /placeholder \{testsDir\}/);
});

test('bad frontmatter is rejected', () => {
  const ok = readFileSync(join(AGENTS_DIR, 'reporter.md'), 'utf8');
  assert.doesNotThrow(() => parseAgentFile(ok));
  assert.throws(() => parseAgentFile(ok.replace('output: ReportSummary', 'output: Nope')), /invalid frontmatter/);
  assert.throws(() => parseAgentFile(ok.replace('  stage: report', '  stage: report\n  sudo: true')), /invalid frontmatter/);
  assert.throws(() => parseAgentFile(ok.replace(/---\n\n[\s\S]*$/, '---\n\nshort')), /too short/);
});
