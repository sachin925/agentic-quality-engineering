// Markdown renderers for committed artifacts. Rendering is code, not model output, so the
// documents always match the validated JSON exactly.
import type { Requirement, TestPlan, XrayMapping, Exploration, Triage, ReportSummary, HealProposal } from '../contracts.js';
import type { JenkinsCase } from '../mcp/adapters/types.js';

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderStory(r: Requirement, source: string): string {
  return `# ${r.storyKey}: ${r.title}

> Source: Jira ${source}. Analysed by the \`story-analyst\` agent.

## Need
${r.summary}

## Acceptance criteria
${r.acceptanceCriteria.map((a) => `- **${a.id}** ${a.text}`).join('\n')}

## Questions for the product owner
${r.ambiguities.length ? r.ambiguities.map((q) => `- [ ] ${q}`).join('\n') : '_None found._'}

## Risks to probe
${r.risks.map((x) => `- ${x}`).join('\n')}

## Out of scope
${r.outOfScope.length ? r.outOfScope.map((x) => `- ${x}`).join('\n') : '_Not stated._'}
`;
}

export function renderPlan(p: TestPlan, map: XrayMapping = []): string {
  const key = (id: string) => map.find((m) => m.testCaseId === id)?.xrayKey ?? '—';
  const a = p.approach;
  const list = (xs: string[]) => xs.map((x) => `- ${x}`).join('\n');
  return `# Test plan: ${p.storyKey}

## Approach
**Scope**\n${list(a.scope)}\n\n**Test levels**\n${list(a.levels)}\n\n**Test data**\n${list(a.testData)}
\n**Entry / exit criteria**\n${list(a.entryExitCriteria)}\n\n**Risks and mitigations**\n${list(a.risksAndMitigations)}\n\n**Out of scope**\n${list(a.outOfScope)}

## Test cases
| ID | Xray | Title | Technique | Priority | Covers | Automate |
|---|---|---|---|---|---|---|
${p.testCases.map((t) => `| ${t.id} | ${key(t.id)} | ${esc(t.title)} | ${t.technique} | ${t.priority} | ${t.coversAC.join(', ')} | ${t.automate ? 'yes' : 'no'} |`).join('\n')}

${p.testCases.map((t) => `### ${t.id} ${key(t.id) !== '—' ? `(${key(t.id)}) ` : ''}${t.title}
_Preconditions:_ ${t.preconditions}

| # | Action | Data | Expected |
|---|---|---|---|
${t.steps.map((s, i) => `| ${i + 1} | ${esc(s.action)} | ${esc(s.data)} | ${esc(s.expected)} |`).join('\n')}
`).join('\n')}`;
}

export function renderExploration(e: Exploration): string {
  return `# Exploration notes: ${e.storyKey}

> Exploratory session run by the \`explorer\` agent through Playwright MCP. This is agent exploration,
> not manual testing: treat suspected defects as leads for a human to confirm.

**Charter:** ${e.charter}

| Area | Kind | Observation | ACs | Screenshot |
|---|---|---|---|---|
${e.observations.map((o) => `| ${esc(o.area)} | ${o.kind} | ${esc(o.observation)} | ${o.relatedAC.join(', ')} | ${o.screenshot ?? ''} |`).join('\n')}

## Locator notes for automation
${e.locatorNotes.map((l) => `- ${l}`).join('\n')}
`;
}

export interface HealDecision { proposal: HealProposal['proposals'][number]; guardFindings: string[]; approved: boolean; note?: string }

export interface ReportInput {
  key: string;
  plan: TestPlan;
  map: XrayMapping;
  baseline: JenkinsCase[];
  final: JenkinsCase[];
  bug: string;
  heals: HealDecision[];
  exploration?: Exploration;
  summary: ReportSummary;
  costs: Record<string, { costUsd: number; turns: number; durationMs: number }>;
  xrayExecution?: string;
}

export function renderReport(i: ReportInput): string {
  const tag = (name: string) => /@[A-Z][A-Z0-9]+-T?\d+/.exec(name)?.[0]?.slice(1);
  const status = (cases: JenkinsCase[], xray: string) => cases.find((c) => tag(c.name) === xray)?.status ?? 'NOT RUN';
  const healed = new Set(i.heals.filter((h) => h.approved && h.proposal.action === 'heal').map((h) => tag(h.proposal.testTitle)));
  const defects = i.heals.filter((h) => h.proposal.action === 'report-defect');

  const finalCounts = { PASSED: 0, FAILED: 0, other: 0 };
  for (const c of i.final) (c.status === 'PASSED' ? finalCounts.PASSED++ : c.status === 'FAILED' ? finalCounts.FAILED++ : finalCounts.other++);

  const acRows = [...new Set(i.plan.testCases.flatMap((t) => t.coversAC))].sort().map((ac) => {
    const cases = i.plan.testCases.filter((t) => t.coversAC.includes(ac));
    const results = cases.map((t) => {
      const x = i.map.find((m) => m.testCaseId === t.id)?.xrayKey ?? t.id;
      if (!t.automate) return `${x}: manual`;
      const s = status(i.final, x);
      return `${x}: ${s}${healed.has(x) ? ' (healed)' : ''}`;
    });
    return `| ${ac} | ${cases.length} | ${results.join('<br>')} |`;
  });

  const totalCost = Object.values(i.costs).reduce((s, c) => s + c.costUsd, 0);
  return `# Test report: ${i.key}

Generated ${new Date().toISOString()} · app variant under test: \`BUG=${i.bug || '(none)'}\`${i.xrayExecution ? ` · Xray execution **${i.xrayExecution}**` : ''}

## Summary
**Recommendation: ${i.summary.recommendation}** · release risk **${i.summary.releaseRisk}**: ${i.summary.riskReason}

${i.summary.executiveSummary}

## Results (computed, not written by the model)
| | Baseline (clean app) | Final (after heals, BUG=${i.bug || 'none'}) |
|---|---|---|
| Passed | ${i.baseline.filter((c) => c.status === 'PASSED').length} | ${finalCounts.PASSED} |
| Failed | ${i.baseline.filter((c) => c.status === 'FAILED').length} | ${finalCounts.FAILED} |
| Healed (human-approved) | – | ${healed.size} |
| Manual (not automated) | ${i.plan.testCases.filter((t) => !t.automate).length} | ${i.plan.testCases.filter((t) => !t.automate).length} |

## Acceptance-criteria coverage
| AC | Cases | Results |
|---|---|---|
${acRows.join('\n')}

## Defects found
${defects.length ? defects.map((d) => `### ${d.proposal.defect?.summary ?? d.proposal.testTitle}
- Test: \`${d.proposal.testTitle}\` · ACs: ${d.proposal.defect?.relatedAC.join(', ') ?? '—'}
- Expected: ${d.proposal.defect?.expected ?? '—'}
- Actual: ${d.proposal.defect?.actual ?? '—'}
- Evidence: ${d.proposal.rationale}`).join('\n\n') : '_None._'}

## Test maintenance (healer)
| Test | Class | Action | Guard | Decision |
|---|---|---|---|---|
${i.heals.map((h) => `| ${esc(h.proposal.testTitle)} | ${h.proposal.classification} | ${h.proposal.action} | ${h.guardFindings.length ? h.guardFindings.map(esc).join('<br>') : 'clean'} | ${h.proposal.action !== 'heal' ? '–' : h.approved ? `approved${h.note ? `: ${esc(h.note)}` : ''}` : 'rejected'} |`).join('\n') || '| – | – | – | – | – |'}

${i.exploration ? `## Exploration leads\n${i.exploration.observations.filter((o) => o.kind !== 'info').map((o) => `- **${o.kind}** (${o.area}): ${o.observation}`).join('\n') || '_No suspected defects._'}\n` : ''}
## Open questions
${i.summary.openQuestions.map((q) => `- ${q}`).join('\n') || '_None._'}

## Agent cost
| Stage | Turns | Duration | Cost (USD, estimate) |
|---|---|---|---|
${Object.entries(i.costs).map(([s, c]) => `| ${s} | ${c.turns} | ${(c.durationMs / 1000).toFixed(0)}s | ${c.costUsd.toFixed(3)} |`).join('\n')}
| **total** | | | **${totalCost.toFixed(3)}** |
`;
}

export function renderTriage(t: Triage, buildUrl: string, bugs: Record<string, string>): string {
  return `# CI triage: ${t.job} #${t.build}

Build: ${buildUrl}

| Test | Class | Root cause | Confidence | Evidence | Action | Jira |
|---|---|---|---|---|---|---|
${t.findings.map((f) => `| ${esc(f.test)} | **${f.classification}** | ${f.rootCause} | ${f.confidence} | ${f.evidence.map((e) => `\`${esc(e).slice(0, 160)}\``).join('<br>')} | ${esc(f.recommendedAction)} | ${bugs[f.test] ?? ''} |`).join('\n')}
`;
}
