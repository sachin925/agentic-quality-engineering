import ts from 'typescript';

/** Root identifier chain of a call, e.g. expect(x).not.toHaveText -> ['expect','not','toHaveText']. */
export function chain(expr: ts.Expression): string[] {
  const out: string[] = [];
  let e: ts.Expression = expr;
  while (true) {
    if (ts.isPropertyAccessExpression(e)) { out.unshift(e.name.text); e = e.expression; }
    else if (ts.isCallExpression(e)) e = e.expression;
    else if (ts.isIdentifier(e)) { out.unshift(e.text); break; }
    else break;
  }
  return out;
}

/**
 * Names of functions in this file that assert, directly or through another helper
 * (e.g. `async function expectAmounts(page, sub, tax, total) { await expect(...)... }`),
 * plus imported functions whose names start with expect, assert or verify (by convention).
 * A call to one of these counts as an assertion, and its literal arguments as expected values.
 */
export function assertionHelpers(sf: ts.SourceFile): Set<string> {
  const bodies = new Map<string, ts.Node>();
  const imported = new Set<string>();
  const visit = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) bodies.set(n.name.text, n.body);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)))
      bodies.set(n.name.text, n.initializer.body);
    if (ts.isImportSpecifier(n) && /^(expect|assert|verify)[A-Z]/.test(n.name.text)) imported.add(n.name.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  const helpers = new Set(imported);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, body] of bodies) {
      if (helpers.has(name)) continue;
      let asserts = false;
      const scan = (m: ts.Node) => {
        if (asserts) return;
        if (ts.isCallExpression(m)) { const c = chain(m.expression); if (c[0] === 'expect' || (c.length === 1 && helpers.has(c[0]!))) asserts = true; }
        ts.forEachChild(m, scan);
      };
      scan(body);
      if (asserts) { helpers.add(name); changed = true; }
    }
  }
  return helpers;
}
