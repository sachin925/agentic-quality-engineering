import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { addedLines, changedSpecs, renderReview } from '../orchestrator/review.js';
import { lintSpec } from '../../scripts/spec-lint.js';
import { compare } from '../../scripts/assertion-guard.js';

test('addedLines maps a unified diff to new-file line numbers', () => {
  const patch = ['--- a/x', '+++ b/x', '@@ -1,3 +1,4 @@', ' a', '-b', '+B', '+C', ' d', '@@ -10,2 +11,2 @@', ' k', '+z'].join('\n');
  assert.deepEqual([...addedLines(patch)], [2, 3, 12]);
});

test('changedSpecs finds added/modified specs with before/after content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-review-'));
  const g = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'tests/DEMO-1'), { recursive: true });
  const v1 = "test('tax @DEMO-T1', async ({ page }) => { await expect(page.getByTestId('tax')).toHaveText('$3.30'); });\n";
  writeFileSync(join(dir, 'tests/DEMO-1/a.spec.ts'), v1);
  g('add', '.'); g('commit', '-qm', 'base');
  g('checkout', '-qb', 'qa/DEMO-1');
  const v2 = v1.replace('$3.30', '$3.29');
  writeFileSync(join(dir, 'tests/DEMO-1/a.spec.ts'), v2);
  writeFileSync(join(dir, 'tests/DEMO-1/b.spec.ts'), "test('new @DEMO-T2', async () => {});\n");
  writeFileSync(join(dir, 'README.md'), 'not a spec');
  g('add', '.'); g('commit', '-qm', 'change');
  const specs = changedSpecs({ gitArgs: ['-C', dir], base: 'main', head: 'qa/DEMO-1' });
  assert.deepEqual(specs.map((s) => s.path), ['tests/DEMO-1/a.spec.ts', 'tests/DEMO-1/b.spec.ts']);
  assert.equal(specs[0]!.before, v1);
  assert.equal(specs[0]!.after, v2);
  assert.equal(specs[1]!.before, '');
  // Deterministic layer on this PR: the faked expected value and the empty test are both blockers.
  assert.ok(compare(specs[0]!.before, specs[0]!.after).some((f) => f.rule === 'EXPECTED_VALUE_CHANGED'));
  assert.ok(lintSpec(specs[1]!.path, specs[1]!.after).some((f) => f.rule === 'NO_ASSERTION' && f.severity === 'blocker'));
});

test('rendered review says it cannot approve and lists tool findings first', () => {
  const md = renderReview({
    review: { verdict: 'changes-requested', summary: 'x', acCoverage: [], comments: [{ file: 'a', line: 3, severity: 'minor', category: 'flakiness', message: 'm' }] },
    deterministic: [{ file: 'a', line: 1, rule: 'HARD_WAIT', severity: 'major', message: 'w' }],
    blockers: 0,
  });
  assert.match(md, /cannot approve or merge/);
  assert.ok(md.indexOf('HARD_WAIT') < md.indexOf('flakiness'));
});
