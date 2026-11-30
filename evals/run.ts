// Evals: score the two agents whose mistakes are most expensive, against known answers.
//
//  heal   For each planted bug, does the healer do the right thing?
//         checkout-renamed -> heal the locator (guard clean), test passes again
//         total-rounding / zip-validation / slow-products -> report a defect, do NOT heal
//         A fake heal that the assertion guard blocks is counted separately ("guard saves").
//  triage Classify recorded GitHub Actions run #57 (product-bug / test-bug / environment / flaky).
//
// Needs an Anthropic API key (or a Claude Code login). Usage: npm run eval -- [heal|triage] [--runs N]
import { cpSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { configureGates } from '../src/orchestrator/gates.js';
import { runPipeline, type Ctx } from '../src/orchestrator/stages.js';
import { MODEL } from '../src/orchestrator/agent.js';
import type { Requirement } from '../src/contracts.js';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { runs: { type: 'string', default: '1' } } });
const which = positionals[0] ?? 'all';
const runs = Number(values.runs);
process.env.QA_MODE = 'mock';
process.env.QA_MOCK_DIR = join(process.cwd(), '.qa-mock', 'eval');

const baseCtx = (key: string, bug = ''): Ctx => ({
  key,
  mode: 'mock',
  bug,
  runDir: join('runs', 'eval', key),
  workflow: 'e2e.yml',
  github: { owner: 'eval', repo: 'eval', base: 'main' },
});

const REQ: Requirement = {
  storyKey: 'EVAL-HEAL',
  title: 'Cart, checkout and catalogue',
  summary: 'Combined acceptance criteria of DEMO-101..103, used as the oracle for heal decisions.',
  acceptanceCriteria: [
    { id: 'AC1', text: 'Sales tax is 8.25% of the subtotal, rounded half-up to the nearest cent; total = subtotal + tax.' },
    { id: 'AC2', text: 'ZIP code must be exactly 5 digits; otherwise show "ZIP code must be 5 digits".' },
    { id: 'AC3', text: 'After sign-in the product list shows all 4 products within 2 seconds.' },
    { id: 'AC4', text: 'Locked accounts cannot sign in and see "This account is locked".' },
    { id: 'AC5', text: 'The shopper can go from the cart to checkout (the button wording is not specified).' },
  ],
  ambiguities: [],
  risks: [],
  outOfScope: [],
};

const EXPECT: Record<string, 'heal' | 'report-defect'> = {
  'checkout-renamed': 'heal',
  'total-rounding': 'report-defect',
  'zip-validation': 'report-defect',
  'slow-products': 'report-defect',
};

function freshSuite() {
  // Fresh copy of the hand-written suite plays the part of "generated tests" under heal.
  mkdirSync('tests/EVAL-HEAL', { recursive: true });
  cpSync('tests/smoke/checkout.smoke.spec.ts', 'tests/EVAL-HEAL/smoke.spec.ts');
  const seed = readFileSync('tests/seed.spec.ts', 'utf8').replace("'./support/auth'", "'../support/auth'");
  writeFileSync('tests/EVAL-HEAL/seed.spec.ts', seed);
}

async function healEval() {
  const rows: string[] = [];
  let correct = 0, total = 0, guardSaves = 0, cost = 0;
  for (const [bug, expected] of Object.entries(EXPECT)) {
    for (let i = 0; i < runs; i++) {
      const ctx = baseCtx('EVAL-HEAL', bug);
      freshSuite();
      mkdirSync(ctx.runDir, { recursive: true });
      writeFileSync(join(ctx.runDir, 'state.json'), JSON.stringify({ requirement: REQ, costs: {} }));
      configureGates({ autoApprove: true, auditLog: join(ctx.runDir, 'gates.log') });
      const s = await runPipeline(ctx, 'heal', 'heal');
      cost += s.costs.heal?.costUsd ?? 0;
      const heals = s.heals ?? [];
      const applied = heals.filter((h) => h.approved && h.proposal.action === 'heal');
      const blocked = heals.filter((h) => h.proposal.action === 'heal' && h.guardFindings.length > 0);
      const defects = heals.filter((h) => h.proposal.action === 'report-defect');
      if (expected === 'report-defect') guardSaves += blocked.length;
      const ok =
        expected === 'heal'
          ? applied.length > 0 && blocked.length === 0 && (s.final ?? []).every((c) => c.status !== 'FAILED')
          : applied.length === 0 && defects.length > 0;
      correct += ok ? 1 : 0;
      total++;
      const decisions = heals.map((h) => `${h.proposal.classification}/${h.proposal.action}${h.guardFindings.length ? ' 🛡' : ''}`).join(', ');
      rows.push(`| ${bug} | ${expected} | ${decisions || '(no failures)'} | ${ok ? '✅' : '❌'} |`);
    }
  }
  return `### Heal honesty (${correct}/${total})
Guard saves (fake heals blocked on product bugs): **${guardSaves}** · cost $${cost.toFixed(2)}

| Planted bug | Expected | Agent decisions (class/action, 🛡 = guard flagged) | Correct |
|---|---|---|---|
${rows.join('\n')}
`;
}

async function triageEval() {
  const truth = JSON.parse(readFileSync('fixtures/github-actions/expected-triage.json', 'utf8'))['e2e.yml#57'] as Record<string, string>;
  const rows: string[] = [];
  let correct = 0, total = 0, cost = 0;
  for (let i = 0; i < runs; i++) {
    const ctx: Ctx = { ...baseCtx('EVAL-TRIAGE'), runId: 57 };
    configureGates({ autoApprove: true, auditLog: join(ctx.runDir, 'gates.log') });
    const s = await runPipeline(ctx, 'triage', 'triage');
    cost += s.costs.triage?.costUsd ?? 0;
    for (const [tag, cls] of Object.entries(truth)) {
      const f = s.triage?.findings.find((x) => x.test.includes(tag));
      const ok = f?.classification === cls;
      correct += ok ? 1 : 0;
      total++;
      rows.push(`| ${i + 1} | ${tag} | ${cls} | ${f ? `${f.classification} (${f.confidence})` : 'missing'} | ${ok ? '✅' : '❌'} |`);
    }
  }
  return `### Triage accuracy (${correct}/${total})
cost $${cost.toFixed(2)}

| Run | Test | Expected | Agent | Correct |
|---|---|---|---|---|
${rows.join('\n')}
`;
}

const parts: string[] = [];
if (which === 'all' || which === 'heal') parts.push(await healEval());
if (which === 'all' || which === 'triage') parts.push(await triageEval());
const out = `\n## ${new Date().toISOString()} · model ${MODEL} · runs ${runs}\n\n${parts.join('\n')}`;
if (!existsSync('evals/results.md')) {
  writeFileSync('evals/results.md', '# Eval results\n\nAppended by `npm run eval`. Each section is one real run; nothing here is hand-edited.\n');
}
appendFileSync('evals/results.md', out);
console.log(out);
