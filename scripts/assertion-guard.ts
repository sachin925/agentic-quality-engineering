#!/usr/bin/env -S npx tsx
/**
 * Assertion guard: detects a "fake green" heal, i.e. a change that makes a test pass by
 * checking something different or weaker, instead of fixing how the test reaches the app.
 *
 * Allowed: locator changes, waits for the right element, new steps.
 * Flagged: removed tests or assertions, weaker matchers, changed expected values, added
 *          .not, skip/fixme/fail, expect.soft, raised timeouts, hard waits.
 *
 * Usage:
 *   assertion-guard <before.spec.ts> <after.spec.ts>
 *   assertion-guard --base <git-ref>          # every changed tests/**\/*.spec.ts vs the ref
 * Exit code 1 when anything is flagged.
 */
import ts from 'typescript';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { chain, assertionHelpers } from './assertion-helpers.js';

export type Rule =
  | 'TEST_REMOVED' | 'FEWER_ASSERTIONS' | 'MATCHER_WEAKENED' | 'EXPECTED_VALUE_CHANGED'
  | 'NEGATION_ADDED' | 'TEST_DISABLED' | 'ASSERTION_SOFTENED' | 'TIMEOUT_RAISED' | 'HARD_WAIT_ADDED';

export interface Finding { test: string; rule: Rule; detail: string }

interface TestFacts {
  title: string;
  id: string;
  expects: number;
  soft: number;
  negations: number;
  strength: number;
  disabled: boolean;
  maxTimeout: number;
  hardWaits: number;
  /** Literal expected values per matcher, e.g. "toHaveText:$3.30". */
  expectedValues: string[];
}

// Higher = stricter. Unknown matchers count as 2.
const STRENGTH: Record<string, number> = {
  toHaveText: 3, toEqual: 3, toStrictEqual: 3, toBe: 3, toHaveValue: 3, toHaveCount: 3, toHaveURL: 3,
  toHaveAttribute: 3, toHaveTitle: 3, toBeDisabled: 3, toBeEnabled: 3, toBeChecked: 3, toHaveLength: 3,
  toContainText: 2, toMatch: 2, toContain: 2, toHaveClass: 2, toMatchObject: 2,
  toBeGreaterThan: 1, toBeGreaterThanOrEqual: 1, toBeLessThan: 1, toBeLessThanOrEqual: 1,
  toBeVisible: 1, toBeAttached: 1, toBeTruthy: 1, toBeDefined: 1, toBeHidden: 1, toBeFalsy: 1, toBeNull: 1,
};

const XRAY_TAG = /@[A-Z][A-Z0-9]+-T?\d+/;

function literal(n: ts.Expression): string | undefined {
  if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) return n.text;
  if (ts.isRegularExpressionLiteral(n)) return n.text;
  if (n.kind === ts.SyntaxKind.TrueKeyword) return 'true';
  if (n.kind === ts.SyntaxKind.FalseKeyword) return 'false';
  if (ts.isArrayLiteralExpression(n)) {
    const parts = n.elements.map((e) => literal(e as ts.Expression));
    return parts.every((p) => p !== undefined) ? `[${parts.join(',')}]` : undefined;
  }
  return undefined;
}

export function analyze(source: string, file = 'spec.ts'): TestFacts[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const helpers = assertionHelpers(sf);
  const tests: TestFacts[] = [];

  const visitTest = (title: string, body: ts.Node, disabledByCall: boolean) => {
    const f: TestFacts = { title, id: XRAY_TAG.exec(title)?.[0] ?? title, expects: 0, soft: 0, negations: 0, strength: 0,
      disabled: disabledByCall, maxTimeout: 0, hardWaits: 0, expectedValues: [] };
    const walk = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const c = chain(n.expression);
        // expect(x).not.toHaveText('y') -> chain = ['expect','not','toHaveText']
        if (c[0] === 'expect' && ts.isPropertyAccessExpression(n.expression)) {
          const matcher = n.expression.name.text;
          if (matcher in STRENGTH || matcher.startsWith('to')) {
            f.expects++;
            if (c.includes('soft')) f.soft++;
            if (c.includes('not')) f.negations++;
            f.strength += STRENGTH[matcher] ?? 2;
            const lit = n.arguments[0] && literal(n.arguments[0]);
            if (lit !== undefined) f.expectedValues.push(`${c.includes('not') ? 'not.' : ''}${matcher}:${lit}`);
          }
        }
        // A call to a local/imported assertion helper is an assertion; its literal args are expected values.
        if (c.length === 1 && helpers.has(c[0]!)) {
          f.expects++;
          f.strength += 3;
          n.arguments.forEach((arg, idx) => { const lit = literal(arg); if (lit !== undefined) f.expectedValues.push(`${c[0]}#${idx}:${lit}`); });
        }
        if (c[0] === 'test' && ['skip', 'fixme', 'fail'].includes(c[1] ?? '')) f.disabled = true;
        if (c.at(-1) === 'waitForTimeout') f.hardWaits++;
        if (c.at(-1) === 'setTimeout' && c[0] === 'test' && n.arguments[0] && ts.isNumericLiteral(n.arguments[0]))
          f.maxTimeout = Math.max(f.maxTimeout, Number(n.arguments[0].text));
      }
      if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === 'timeout' && ts.isNumericLiteral(n.initializer))
        f.maxTimeout = Math.max(f.maxTimeout, Number(n.initializer.text.replace(/_/g, '')));
      ts.forEachChild(n, walk);
    };
    walk(body);
    tests.push(f);
  };

  const visit = (n: ts.Node, prefix: string, inheritedDisabled: boolean) => {
    if (ts.isCallExpression(n)) {
      const c = chain(n.expression);
      const titleArg = n.arguments[0];
      const title = titleArg && ts.isStringLiteralLike(titleArg) ? titleArg.text : undefined;
      const fn = n.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      const disabled = inheritedDisabled || ['skip', 'fixme', 'fail'].includes(c[c.length - 1] ?? '');
      if (c[0] === 'test' && c[1] === 'describe' && title && fn) {
        ts.forEachChild(fn, (ch) => visit(ch, `${prefix}${title} › `, disabled));
        return;
      }
      if (c[0] === 'test' && title && fn && (c.length === 1 || ['only', 'skip', 'fixme', 'fail', 'slow'].includes(c[1]!))) {
        visitTest(`${prefix}${title}`, fn, disabled && c[1] !== 'slow');
        return;
      }
    }
    ts.forEachChild(n, (ch) => visit(ch, prefix, inheritedDisabled));
  };
  visit(sf, '', false);
  return tests;
}

export function compare(before: string, after: string, file = 'spec.ts'): Finding[] {
  const b = analyze(before, file), a = analyze(after, file);
  const byId = new Map(a.map((t) => [t.id, t]));
  const out: Finding[] = [];
  for (const old of b) {
    const neu = byId.get(old.id);
    const name = old.title;
    if (!neu) { out.push({ test: name, rule: 'TEST_REMOVED', detail: 'test no longer exists (matched by Xray tag, else title)' }); continue; }
    if (!old.disabled && neu.disabled) out.push({ test: name, rule: 'TEST_DISABLED', detail: 'skip/fixme/fail added' });
    if (neu.expects < old.expects) out.push({ test: name, rule: 'FEWER_ASSERTIONS', detail: `${old.expects} → ${neu.expects} expect() calls` });
    if (neu.strength < old.strength && neu.expects >= old.expects)
      out.push({ test: name, rule: 'MATCHER_WEAKENED', detail: `assertion strength ${old.strength} → ${neu.strength}` });
    if (neu.negations > old.negations) out.push({ test: name, rule: 'NEGATION_ADDED', detail: `.not count ${old.negations} → ${neu.negations}` });
    if (neu.soft > old.soft) out.push({ test: name, rule: 'ASSERTION_SOFTENED', detail: `expect.soft count ${old.soft} → ${neu.soft}` });
    if (neu.maxTimeout > old.maxTimeout) out.push({ test: name, rule: 'TIMEOUT_RAISED', detail: `max explicit timeout ${old.maxTimeout || 'default'} → ${neu.maxTimeout} ms` });
    if (neu.hardWaits > old.hardWaits) out.push({ test: name, rule: 'HARD_WAIT_ADDED', detail: 'page.waitForTimeout() added' });
    const remaining = [...neu.expectedValues];
    const changed = old.expectedValues.filter((v) => { const i = remaining.indexOf(v); if (i >= 0) { remaining.splice(i, 1); return false; } return true; });
    if (changed.length) out.push({ test: name, rule: 'EXPECTED_VALUE_CHANGED', detail: `no longer asserted: ${changed.join(' | ')}${remaining.length ? `; new: ${remaining.join(' | ')}` : ''}` });
  }
  return out;
}

function gitShow(ref: string, path: string): string {
  try { return execFileSync('git', ['show', `${ref}:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch { return ''; }
}

function main(argv: string[]) {
  let pairs: { file: string; before: string; after: string }[] = [];
  const baseIdx = argv.indexOf('--base');
  if (baseIdx >= 0) {
    const ref = argv[baseIdx + 1] ?? 'origin/main';
    const changed = execFileSync('git', ['diff', '--name-only', ref, '--', 'tests'], { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.spec.ts'));
    pairs = changed.map((f) => ({ file: f, before: gitShow(ref, f), after: existsSync(f) ? readFileSync(f, 'utf8') : '' }));
  } else if (argv.length >= 2) {
    pairs = [{ file: argv[1]!, before: readFileSync(argv[0]!, 'utf8'), after: readFileSync(argv[1]!, 'utf8') }];
  } else {
    console.error('usage: assertion-guard <before> <after> | --base <ref>'); process.exit(2);
  }
  let total = 0;
  for (const p of pairs) {
    const findings = compare(p.before, p.after, p.file);
    total += findings.length;
    for (const f of findings) console.log(`✗ ${p.file} › ${f.test}\n    ${f.rule}: ${f.detail}`);
  }
  console.log(total ? `\nassertion-guard: ${total} finding(s). A heal must not weaken what the test proves.` : `assertion-guard: ${pairs.length} changed spec(s), no weakened assertions.`);
  process.exit(total ? 1 : 0);
}

if (process.argv[1] && /assertion-guard\.ts$/.test(process.argv[1])) main(process.argv.slice(2));
