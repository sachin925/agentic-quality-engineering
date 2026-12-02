// Loads agent definitions from .claude/agents/<name>.md.
//
// One file = one agent: Claude Code subagent frontmatter (name, description, tools), plus a `pipeline:`
// block that this orchestrator reads (stage, output contract, effort, turns, MCP servers, read/write/bash
// limits), plus the system prompt as the Markdown body.
//
// The same files work as interactive subagents in Claude Code (e.g. "@healer"). There, `pipeline:` is
// ignored, so its limits are advice only. They are enforced only when the pipeline runs (policy hook,
// gates, assertion-guard).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import type { EffortLevel } from '@anthropic-ai/claude-agent-sdk';
import * as C from '../contracts.js';
import type { StagePolicy } from '../orchestrator/policy.js';

export const AGENTS_DIR = join(process.cwd(), '.claude', 'agents');
const SHARED = join(process.cwd(), 'src', 'agents', '_shared.md');

/** Output contracts an agent file may name. */
export const CONTRACTS = {
  Requirement: C.Requirement, TestPlan: C.TestPlan, Exploration: C.Exploration, Generation: C.Generation,
  HealProposal: C.HealProposal, ReportSummary: C.ReportSummary, PublishResult: C.PublishResult,
  CodeReview: C.CodeReview, Triage: C.Triage,
} as const;
export type ContractName = keyof typeof CONTRACTS;

const BUILTIN = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'Bash', 'NotebookEdit']);

const Frontmatter = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  description: z.string().min(20),
  tools: z.string().optional(),
  pipeline: z.object({
    stage: z.string(),
    output: z.enum(Object.keys(CONTRACTS) as [ContractName, ...ContractName[]]),
    effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
    maxTurns: z.number().int().positive().optional(),
    mcp: z.array(z.enum(['qa-tools', 'playwright', 'github'])).default([]),
    autoAllow: z.array(z.string()).default([]),
    reads: z.array(z.string()).optional(),
    writes: z.array(z.string()).optional(),
    bash: z.array(z.string()).optional(),
  }).strict(),
}).strict();

export interface AgentDef {
  name: string;
  description: string;
  stage: string;
  output: ContractName;
  systemPrompt: string;
  /** Built-in Claude Code tools the agent can see. */
  builtinTools: string[];
  /** MCP servers to start for it (configs are built by the orchestrator, which knows the mode and paths). */
  mcp: ('qa-tools' | 'playwright' | 'github')[];
  autoAllow: string[];
  policy: StagePolicy;
  effort?: EffortLevel;
  maxTurns?: number;
  file: string;
}

export function parseAgentFile(text: string, file = 'agent.md'): { fm: z.infer<typeof Frontmatter>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file}: missing --- frontmatter ---`);
  const fm = Frontmatter.safeParse(parse(m[1]!));
  if (!fm.success) throw new Error(`${file}: invalid frontmatter\n${fm.error.message}`);
  const body = m[2]!.trim();
  if (body.length < 100) throw new Error(`${file}: prompt body is missing or too short`);
  return { fm: fm.data, body };
}

/** `{testsDir}` style placeholders in limits are filled from `vars`; an unfilled one is an error. */
function fill(values: string[] | undefined, vars: Record<string, string>, file: string): string[] | undefined {
  return values?.map((v) => v.replace(/\{(\w+)\}/g, (_, k: string) => {
    if (!(k in vars)) throw new Error(`${file}: placeholder {${k}} has no value for this run`);
    return vars[k]!;
  }));
}

export function loadAgent(name: string, vars: Record<string, string> = {}): AgentDef {
  const file = join(AGENTS_DIR, `${name}.md`);
  const { fm, body } = parseAgentFile(readFileSync(file, 'utf8'), file);
  if (fm.name !== name) throw new Error(`${file}: name "${fm.name}" does not match the file name`);
  const tools = (fm.tools ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  const p = fm.pipeline;
  return {
    name: fm.name,
    description: fm.description,
    stage: p.stage,
    output: p.output,
    systemPrompt: `${readFileSync(SHARED, 'utf8').trim()}\n\n${body}`,
    builtinTools: tools.filter((t) => BUILTIN.has(t)),
    mcp: p.mcp,
    autoAllow: p.autoAllow,
    policy: { readableDirs: fill(p.reads, vars, file), writableDirs: fill(p.writes, vars, file), bashPrefixes: fill(p.bash, vars, file) },
    effort: p.effort,
    maxTurns: p.maxTurns,
    file,
  };
}

export const listAgents = () => readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).sort();
