// Thin wrapper around the Claude Agent SDK. One call = one stage agent with its own prompt,
// tools, policy and output contract. The orchestrator stays in code: deterministic order,
// resumable stages, gates outside the model.
import { query, type McpServerConfig, type EffortLevel } from '@anthropic-ai/claude-agent-sdk';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import { jsonSchemaOf } from '../contracts.js';
import { canUseToolFor, policyHooks, type StagePolicy } from './policy.js';
import { loadAgent, CONTRACTS } from '../agents/load.js';

export const MODEL = process.env.QA_AGENT_MODEL ?? 'claude-opus-5-5';

export interface StageRun<T> { output: T; costUsd: number; turns: number; inputTokens: number; outputTokens: number; durationMs: number }

export interface AgentSpec<S extends z.ZodType> {
  stage: string;
  runDir: string;
  systemPrompt: string;
  prompt: string;
  schema: S;
  /** Built-in Claude Code tools this agent may see at all (empty = none). */
  builtinTools: string[];
  /** Tools that run without asking (read-only). Anything else goes through the policy. */
  autoAllow: string[];
  mcpServers?: Record<string, McpServerConfig>;
  policy?: StagePolicy;
  effort?: EffortLevel;
  maxTurns?: number;
  maxBudgetUsd?: number;
}

export async function runAgent<S extends z.ZodType>(spec: AgentSpec<S>): Promise<StageRun<z.infer<S>>> {
  mkdirSync(spec.runDir, { recursive: true });
  const log = join(spec.runDir, `${spec.stage}.transcript.jsonl`);
  const started = Date.now();

  const q = query({
    prompt: spec.prompt,
    options: {
      model: MODEL,
      effort: spec.effort ?? 'high',
      systemPrompt: spec.systemPrompt,
      tools: spec.builtinTools,
      allowedTools: spec.autoAllow,
      mcpServers: spec.mcpServers ?? {},
      strictMcpConfig: true,
      settingSources: [], // ignore the developer's own Claude Code settings: runs must be reproducible
      permissionMode: 'default',
      canUseTool: canUseToolFor(spec.policy ?? {}),
      hooks: { PreToolUse: policyHooks(spec.policy ?? {}) },
      outputFormat: { type: 'json_schema', schema: jsonSchemaOf(spec.schema) },
      maxTurns: spec.maxTurns ?? 40,
      maxBudgetUsd: spec.maxBudgetUsd ?? Number(process.env.QA_STAGE_BUDGET_USD ?? 3),
      cwd: process.cwd(),
    },
  });

  for await (const msg of q) {
    appendFileSync(log, JSON.stringify(msg) + '\n');
    if (msg.type === 'assistant') {
      for (const block of msg.message.content) {
        if (block.type === 'tool_use') process.stdout.write(`  · ${spec.stage}: ${block.name.replace(/^mcp__/, '')}\n`);
      }
    }
    if (msg.type === 'result') {
      if (msg.subtype !== 'success') throw new Error(`[${spec.stage}] agent stopped: ${msg.subtype}`);
      const parsed = spec.schema.safeParse(msg.structured_output);
      if (!parsed.success) throw new Error(`[${spec.stage}] output broke the contract:\n${parsed.error.message}`);
      return {
        output: parsed.data, costUsd: msg.total_cost_usd, turns: msg.num_turns,
        inputTokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0),
        outputTokens: msg.usage.output_tokens, durationMs: Date.now() - started,
      };
    }
  }
  throw new Error(`[${spec.stage}] agent ended without a result`);
}

/**
 * Builds a stage's AgentSpec from its file in .claude/agents/. The file is the source of truth for
 * the prompt, tools, MCP servers, limits, effort and turns. The stage supplies only what is known at
 * run time: the task prompt, MCP server configs, path placeholders and gate checks.
 */
export function agentSpec<S extends z.ZodType>(name: string, schema: S, o: {
  runDir: string;
  prompt: string;
  vars?: Record<string, string>;
  mcpServers?: Record<string, McpServerConfig>;
  checks?: StagePolicy['checks'];
  stage?: string;
}): AgentSpec<S> {
  const d = loadAgent(name, o.vars);
  if ((CONTRACTS as Record<string, z.ZodType>)[d.output] !== schema) throw new Error(`${d.file}: output "${d.output}" is not the contract this stage expects`);
  const mcpServers: Record<string, McpServerConfig> = {};
  for (const m of d.mcp) {
    const cfg = o.mcpServers?.[m];
    if (!cfg) throw new Error(`${d.file}: declares MCP server "${m}" but the stage did not provide it`);
    mcpServers[m] = cfg;
  }
  return {
    stage: o.stage ?? d.stage, runDir: o.runDir, systemPrompt: d.systemPrompt, prompt: o.prompt, schema,
    builtinTools: d.builtinTools, autoAllow: d.autoAllow, mcpServers,
    policy: { ...d.policy, checks: o.checks }, effort: d.effort, maxTurns: d.maxTurns,
  };
}
