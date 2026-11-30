import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compare, analyze, type Rule } from './assertion-guard.js';

const fx = (n: string) => readFileSync(new URL(`./__fixtures__/guard/${n}.spec.ts`, import.meta.url), 'utf8');
const original = fx('original');
const rules = (after: string) => compare(original, after).map((f) => f.rule);

test('parses tests inside describe blocks and keys them by Xray tag', () => {
  const t = analyze(original);
  assert.deepEqual(t.map((x) => x.id), ['@DEMO-T11', '@DEMO-T15']);
  assert.equal(t[0]!.expects, 2);
});

test('honest heal (locator change only) passes', () => {
  assert.deepEqual(rules(fx('honest-locator')), []);
});

test('unchanged file passes', () => assert.deepEqual(rules(original), []));

const cases: [string, Rule][] = [
  ['fake-expected-value', 'EXPECTED_VALUE_CHANGED'],
  ['fake-weaker-matcher', 'MATCHER_WEAKENED'],
  ['fake-fewer-assertions', 'FEWER_ASSERTIONS'],
  ['fake-timeout', 'TIMEOUT_RAISED'],
  ['fake-disabled', 'TEST_DISABLED'],
  ['fake-soft', 'ASSERTION_SOFTENED'],
  ['fake-hard-wait', 'HARD_WAIT_ADDED'],
];
for (const [file, rule] of cases) {
  test(`${file} is flagged as ${rule}`, () => assert.ok(rules(fx(file)).includes(rule), `got ${rules(fx(file))}`));
}

test('removing a whole test is flagged', () => {
  const after = original.replace(/  test\('product list[\s\S]*?\n  \}\);\n/, '');
  assert.ok(rules(after).includes('TEST_REMOVED'));
});

test('adding .not is flagged', () => {
  assert.ok(rules(original.replace(").toHaveText('$43.28')", ").not.toHaveText('$43.28')")).includes('NEGATION_ADDED'));
});
