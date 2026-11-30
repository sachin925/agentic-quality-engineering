// The JSON contracts every stage hands to the next one.
// Agents return these through the Agent SDK's structured output (json_schema), and the
// orchestrator re-validates them with zod. A malformed hand-off fails loudly instead of drifting.
import { z } from 'zod';

export const AcceptanceCriterion = z.object({
  id: z.string().regex(/^AC\d+$/).describe('AC1, AC2, ... in story order'),
  text: z.string().min(5),
});

export const Requirement = z.object({
  storyKey: z.string(),
  title: z.string(),
  summary: z.string().describe('One-paragraph restatement of the user need'),
  acceptanceCriteria: z.array(AcceptanceCriterion).min(1),
  ambiguities: z.array(z.string()).describe('Questions a tester would ask the product owner; empty only if there truly are none'),
  risks: z.array(z.string()),
  outOfScope: z.array(z.string()),
});
export type Requirement = z.infer<typeof Requirement>;

export const TestStep = z.object({ action: z.string(), data: z.string().default(''), expected: z.string() });

export const TestCase = z.object({
  id: z.string().regex(/^TC\d+$/),
  title: z.string(),
  technique: z.enum(['positive', 'negative', 'boundary', 'equivalence', 'state-transition', 'exploratory-charter']),
  priority: z.enum(['P1', 'P2', 'P3']),
  coversAC: z.array(z.string().regex(/^AC\d+$/)).min(1),
  preconditions: z.string(),
  steps: z.array(TestStep).min(1),
  automate: z.boolean().describe('false for cases that need human judgement'),
});
export type TestCase = z.infer<typeof TestCase>;

export const TestPlan = z.object({
  storyKey: z.string(),
  approach: z.object({
    scope: z.array(z.string()),
    levels: z.array(z.string()).describe('e.g. UI e2e, API, accessibility, exploratory'),
    testData: z.array(z.string()),
    entryExitCriteria: z.array(z.string()),
    risksAndMitigations: z.array(z.string()),
    outOfScope: z.array(z.string()),
  }),
  testCases: z.array(TestCase).min(1),
});
export type TestPlan = z.infer<typeof TestPlan>;

export const XrayMapping = z.array(z.object({ testCaseId: z.string(), xrayKey: z.string() }));
export type XrayMapping = z.infer<typeof XrayMapping>;

export const Exploration = z.object({
  storyKey: z.string(),
  charter: z.string(),
  observations: z.array(
    z.object({
      area: z.string(),
      observation: z.string(),
      kind: z.enum(['info', 'suspected-defect', 'testability', 'question']),
      relatedAC: z.array(z.string()).default([]),
      screenshot: z.string().optional().describe('File name under the exploration folder'),
    }),
  ),
  locatorNotes: z.array(z.string()).describe('Stable roles/labels/test ids seen in the app, for the generator'),
});
export type Exploration = z.infer<typeof Exploration>;

export const Generation = z.object({
  files: z.array(z.string()).min(1).describe('Repo-relative spec paths written'),
  tests: z.array(z.object({ xrayKey: z.string(), title: z.string(), file: z.string() })),
  notAutomated: z.array(z.object({ testCaseId: z.string(), reason: z.string() })),
});
export type Generation = z.infer<typeof Generation>;

export const FailureClass = z.enum(['product-bug', 'test-bug', 'environment', 'flaky']);
export type FailureClass = z.infer<typeof FailureClass>;

export const HealProposal = z.object({
  proposals: z.array(
    z.object({
      testTitle: z.string(),
      file: z.string(),
      classification: FailureClass,
      rationale: z.string().describe('Evidence-based: what the app does now vs what the AC says'),
      action: z.enum(['heal', 'report-defect', 'quarantine', 'none']),
      newFileContent: z.string().optional().describe('Full updated spec file when action=heal'),
      defect: z
        .object({ summary: z.string(), stepsToReproduce: z.array(z.string()), expected: z.string(), actual: z.string(), relatedAC: z.array(z.string()) })
        .optional(),
    }),
  ),
});
export type HealProposal = z.infer<typeof HealProposal>;

export const Triage = z.object({
  workflow: z.string(),
  runId: z.number(),
  findings: z.array(
    z.object({
      test: z.string(),
      classification: FailureClass,
      rootCause: z.string().describe('Short kebab-case id shared by every finding with the same underlying cause, e.g. "tax-truncated"'),
      confidence: z.enum(['high', 'medium', 'low']),
      evidence: z.array(z.string()).min(1).describe('Quoted log lines / test-report fields that justify the class'),
      recommendedAction: z.string(),
      bugDraft: z.object({ summary: z.string(), description: z.string() }).optional(),
    }),
  ),
});
export type Triage = z.infer<typeof Triage>;

/** JSON Schema for the Agent SDK's outputFormat. */
export const jsonSchemaOf = (schema: z.ZodType) => z.toJSONSchema(schema, { target: 'draft-7' }) as Record<string, unknown>;

export const ReportSummary = z.object({
  executiveSummary: z.string(),
  releaseRisk: z.enum(['low', 'medium', 'high']),
  riskReason: z.string(),
  openQuestions: z.array(z.string()),
  recommendation: z.enum(['ship', 'ship with known issues', 'do not ship']),
});
export type ReportSummary = z.infer<typeof ReportSummary>;

export const PublishResult = z.object({
  branch: z.string(),
  commitSha: z.string().optional(),
  pullRequestUrl: z.string().optional(),
  problems: z.array(z.string()).describe('Denied calls or errors, empty when everything succeeded'),
});
export type PublishResult = z.infer<typeof PublishResult>;

export const ReviewComment = z.object({
  file: z.string().describe('Repo-relative path'),
  line: z.number().int().min(1).describe('Line in the NEW version of the file'),
  severity: z.enum(['blocker', 'major', 'minor', 'nit']),
  category: z.enum(['correctness', 'assertion-strength', 'traceability', 'flakiness', 'locators', 'isolation', 'maintainability', 'security']),
  message: z.string(),
  suggestion: z.string().optional().describe('Replacement code for that line, only when it is a drop-in fix'),
});
export type ReviewComment = z.infer<typeof ReviewComment>;

export const CodeReview = z.object({
  verdict: z.enum(['looks-good', 'changes-requested', 'needs-discussion']),
  summary: z.string().describe('2-4 sentences for the PR author'),
  acCoverage: z.array(z.object({
    ac: z.string(),
    tests: z.array(z.string()).describe('Xray keys or test titles'),
    assessment: z.enum(['covered', 'weak', 'missing']),
    note: z.string(),
  })),
  comments: z.array(ReviewComment),
});
export type CodeReview = z.infer<typeof CodeReview>;
