#!/usr/bin/env -S npx tsx
/**
 * spec-lint: deterministic checks for Playwright specs, with exact line numbers.
 * The code-review agent receives these findings as facts, then adds the judgement calls on top.
 *
 * Usage: spec-lint <file...>   (exit 1 when a blocker is found)
 */
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { chain, assertionHelpers } from './assertion-helpers.js';

export type Severity = 'blocker' | 'major' | 'minor' | 'nit';
export interface LintFinding { file: string; line: number; rule: string; severity: Severity; message: string }

const XRAY_TAG = /@[A-Z][A-Z0-9]+-T?\d+/;
const CSS_OR_XPATH = /^(\/\/|xpath=|css=|[.#][\w-]|\w+\s*>|\[[\w-]+=|.*:nth-)/;

/** `storyDir` true for agent-generated suites (tests/<KEY>/), which must carry Xray tags. */
export function lintSpec(file: string, source: string, { requireXrayTag = /tests\/[A-Z][A-Z0-9]+-\d+\//.test(file) } = {}): LintFinding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const helpers = assertionHelpers(sf);
  const out: LintFinding[] = [];
  const at = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const add = (n: ts.Node, rule: string, severity: Severity, message: string) => out.push({ file, line: at(n), rule, severity, message });

  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const c = chain(n.expression);
      const last = c.at(-1);
      const arg0 = n.arguments[0];
      const title = arg0 && ts.isStringLiteralLike(arg0) ? arg0.text : undefined;
      const fn = n.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      if (c[0] === 'test' && c[1] === 'only') add(n, 'FOCUSED_TEST', 'blocker', 'test.only would silently skip every other test in CI.');
      if (c[0] === 'test' && ['skip', 'fixme'].includes(c[1] ?? '')) add(n, 'DISABLED_TEST', 'major', `test.${c[1]} disables a check; link the defect or remove it.`);
      if (last === 'waitForTimeout') add(n, 'HARD_WAIT', 'major', 'page.waitForTimeout is a fixed sleep: wait for a condition (expect(...).toBeVisible(), waitForResponse) instead.');
      if ((last === 'locator' || last === '$' || last === '$$') && arg0 && ts.isStringLiteralLike(arg0) && CSS_OR_XPATH.test(arg0.text))
        add(n, 'BRITTLE_LOCATOR', 'major', `CSS/XPath locator "${arg0.text}": use getByRole / getByLabel / getByTestId.`);
      if (last === 'goto' && arg0 && ts.isStringLiteralLike(arg0) && /^https?:\/\//.test(arg0.text))
        add(n, 'HARDCODED_URL', 'minor', 'Absolute URL in goto(): use a path so baseURL from the config applies.');
      if (c[0] === 'test' && (c.length === 1 || c[1] === 'only') && title && fn) {
        if (requireXrayTag && !XRAY_TAG.test(title)) add(n, 'MISSING_XRAY_TAG', 'major', 'Generated tests must carry their Xray key (e.g. @DEMO-T11) for traceability and results import.');
        let expects = 0;
        const count = (m: ts.Node) => {
          if (ts.isCallExpression(m)) { const k = chain(m.expression); if (k[0] === 'expect' || (k.length === 1 && helpers.has(k[0]!))) expects++; }
          ts.forEachChild(m, count);
        };
        count(fn);
        if (expects === 0) add(n, 'NO_ASSERTION', 'blocker', 'Test has no expect(): it can only fail by crashing.');
      }
    }
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === 'timeout' && ts.isNumericLiteral(n.initializer)
      && Number(n.initializer.text.replace(/_/g, '')) > 10_000)
      add(n, 'LONG_TIMEOUT', 'minor', `timeout ${n.initializer.text} ms: is that what the AC allows, or hiding slowness?`);
    if (ts.isStringLiteralLike(n) && /(?:password|token|secret)\s*[:=]/i.test(n.text)) add(n, 'POSSIBLE_SECRET', 'blocker', 'String looks like a credential.');
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

if (process.argv[1] && /spec-lint\.ts$/.test(process.argv[1])) {
  const files = process.argv.slice(2);
  const all = files.flatMap((f) => lintSpec(f, readFileSync(f, 'utf8')));
  for (const f of all) console.log(`${f.file}:${f.line}  ${f.severity.padEnd(7)} ${f.rule}  ${f.message}`);
  console.log(`spec-lint: ${files.length} file(s), ${all.length} finding(s)`);
  process.exit(all.some((f) => f.severity === 'blocker') ? 1 : 0);
}
