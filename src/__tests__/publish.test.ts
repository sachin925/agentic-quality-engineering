import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishableFiles, secretScan } from '../orchestrator/stages.js';

test('publish allowlist is limited to the story and skips binaries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-pub-'));
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    for (const d of ['user-stories', 'specs', 'tests/DEMO-1', 'tests/DEMO-2', 'test-results/DEMO-1/exploration']) mkdirSync(d, { recursive: true });
    writeFileSync('user-stories/DEMO-1.md', '#'); writeFileSync('specs/DEMO-1-test-plan.md', '#');
    writeFileSync('tests/DEMO-1/a.spec.ts', ''); writeFileSync('tests/DEMO-2/b.spec.ts', '');
    writeFileSync('test-results/DEMO-1/report.md', ''); writeFileSync('test-results/DEMO-1/exploration/cart.png', '');
    writeFileSync('.env', 'X=1');
    const { files, skipped } = publishableFiles('DEMO-1');
    assert.deepEqual(files.sort(), ['specs/DEMO-1-test-plan.md', 'test-results/DEMO-1/report.md', 'tests/DEMO-1/a.spec.ts', 'user-stories/DEMO-1.md']);
    assert.deepEqual(skipped, ['test-results/DEMO-1/exploration/cart.png']);
  } finally { process.chdir(cwd); }
});

test('secret scan catches common token shapes and ignores demo credentials', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-sec-'));
  const bad = join(dir, 'bad.md'), ok = join(dir, 'ok.ts');
  writeFileSync(bad, `token: ghp_${'a'.repeat(36)}\nkey sk-ant-api03-${'b'.repeat(30)}`);
  writeFileSync(ok, "await login(page, 'standard_user', 'secret');");
  assert.equal(secretScan([bad]).length, 2);
  assert.deepEqual(secretScan([ok]), []);
});
