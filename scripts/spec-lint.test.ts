import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lintSpec } from './spec-lint.js';

const bad = readFileSync(new URL('./__fixtures__/lint/bad.spec.ts', import.meta.url), 'utf8');
const rules = (src: string, file = 'tests/DEMO-1/x.spec.ts') => lintSpec(file, src).map((f) => `${f.line}:${f.rule}`);

test('flags each rule on the exact line', () => {
  assert.deepEqual(rules(bad).sort(), [
    '10:DISABLED_TEST', '2:FOCUSED_TEST', '2:MISSING_XRAY_TAG', '2:NO_ASSERTION', '3:HARDCODED_URL',
    '4:BRITTLE_LOCATOR', '5:HARD_WAIT', '8:LONG_TIMEOUT',
  ].sort());
});

test('hand-written suites outside story folders do not need Xray tags', () => {
  assert.ok(!rules(bad, 'tests/smoke/x.spec.ts').some((r) => r.endsWith('MISSING_XRAY_TAG')));
});

test('the agent-generated DEMO-101 suite and the seed are clean', () => {
  for (const f of ['tests/DEMO-101/cart.spec.ts', 'tests/seed.spec.ts', 'tests/smoke/checkout.smoke.spec.ts'])
    assert.deepEqual(lintSpec(f, readFileSync(f, 'utf8')), [], f);
});
