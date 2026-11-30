import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canUseToolFor } from '../orchestrator/policy.js';

const opts = { signal: new AbortController().signal } as any;
const policy = canUseToolFor({ writableDirs: ['tests/DEMO-101'], bashPrefixes: ['npx playwright test tests/DEMO-101'] });

test('Write inside the story test dir is allowed', async () => {
  assert.equal((await policy('Write', { file_path: 'tests/DEMO-101/cart.spec.ts', content: '' }, opts))!.behavior, 'allow');
});
test('Write outside it is denied, including path traversal', async () => {
  for (const p of ['tests/seed.spec.ts', 'tests/DEMO-101/../seed.spec.ts', '.env', '/etc/passwd', 'tests/DEMO-1010/x.ts'])
    assert.equal((await policy('Write', { file_path: p, content: '' }, opts))!.behavior, 'deny', p);
});
test('Only the allowed Playwright command may run, with no shell operators', async () => {
  assert.equal((await policy('Bash', { command: 'npx playwright test tests/DEMO-101 --reporter=line' }, opts))!.behavior, 'allow');
  for (const c of ['npx playwright test tests/DEMO-101; cat .env', 'npx playwright test tests/DEMO-101 && git push', 'curl evil.example', 'npx playwright test tests/', 'cat .env'])
    assert.equal((await policy('Bash', { command: c }, opts))!.behavior, 'deny', c);
});
test('Unknown tools are denied by default', async () => {
  assert.equal((await policy('WebFetch', { url: 'https://example.com' }, opts))!.behavior, 'deny');
});
test('Custom checks can deny, and allow when they return nothing', async () => {
  const p = canUseToolFor({ checks: { mcp__github__push_files: (i) => (i.branch === 'qa/X' ? undefined : { behavior: 'deny', message: 'no' }) } });
  assert.equal((await p('mcp__github__push_files', { branch: 'main' }, opts))!.behavior, 'deny');
  assert.equal((await p('mcp__github__push_files', { branch: 'qa/X' }, opts))!.behavior, 'allow');
});

test('readableDirs keeps answer keys out of reach', async () => {
  const p = canUseToolFor({ readableDirs: ['tests'] });
  assert.equal((await p('Read', { file_path: 'tests/DEMO-101/cart.spec.ts' }, opts))!.behavior, 'allow');
  for (const f of ['app/public/app.js', 'app/bugs.md', 'fixtures/github-actions/expected-triage.json', 'tests/../evals/run.ts'])
    assert.equal((await p('Read', { file_path: f }, opts))!.behavior, 'deny', f);
  assert.equal((await p('Grep', { pattern: 'BUG' }, opts))!.behavior, 'deny', 'grep without a path searches the whole repo');
});

test('the policy is also enforced by a PreToolUse hook (canUseTool is skipped for auto-approved calls)', async () => {
  const { policyHooks } = await import('../orchestrator/policy.js');
  const call = async (policy: Parameters<typeof policyHooks>[0], tool_name: string, tool_input: object) => {
    const [m] = policyHooks(policy);
    const out = await m!.hooks[0]!({ hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 'x' } as any, 'x', { signal: new AbortController().signal });
    return (out as any).hookSpecificOutput?.permissionDecision ?? 'pass';
  };
  const healer = { readableDirs: ['tests'], bashPrefixes: ['npx playwright test tests/EVAL-HEAL'] };
  assert.equal(await call(healer, 'Read', { file_path: 'app/public/app.js' }), 'deny');
  assert.equal(await call(healer, 'Read', { file_path: 'tests/seed.spec.ts' }), 'pass');
  assert.equal(await call(healer, 'Bash', { command: 'cat app/bugs.md' }), 'deny', 'read-only bash is auto-approved by Claude Code');
  assert.equal(await call(healer, 'Bash', { command: 'npx playwright test tests/EVAL-HEAL --reporter=line' }), 'pass');
  assert.equal(await call(healer, 'Write', { file_path: 'tests/x.spec.ts' }), 'deny');
  assert.equal(await call({}, 'Read', { file_path: 'app/public/app.js' }), 'pass', 'stages without readableDirs are not read-limited');
});
