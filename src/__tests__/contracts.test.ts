import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../contracts.js';

test('every stage contract converts to a JSON Schema for structured output', () => {
  for (const s of [C.Requirement, C.TestPlan, C.Exploration, C.Generation, C.HealProposal, C.Triage, C.ReportSummary, C.PublishResult]) {
    const js = C.jsonSchemaOf(s);
    assert.equal(js.type, 'object');
  }
});

test('a test case must trace to at least one AC', () => {
  const r = C.TestCase.safeParse({ id: 'TC1', title: 't', technique: 'positive', priority: 'P1', coversAC: [], preconditions: '', steps: [{ action: 'a', expected: 'b' }], automate: true });
  assert.equal(r.success, false);
});

test('triage findings need evidence', () => {
  const r = C.Triage.safeParse({ workflow: 'e2e.yml', runId: 1, findings: [{ test: 't', classification: 'flaky', rootCause: 'x', confidence: 'high', evidence: [], recommendedAction: 'x' }] });
  assert.equal(r.success, false);
});
