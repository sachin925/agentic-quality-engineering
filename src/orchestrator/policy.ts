// Per-stage tool policy, enforced in code through the Agent SDK's canUseTool callback.
// Prompts say what an agent *should* do; this says what it *can* do.
import type { CanUseTool, PermissionResult, HookCallbackMatcher, PreToolUseHookInput } from '@anthropic-ai/claude-agent-sdk';
import { resolve, relative } from 'node:path';

export interface StagePolicy {
  /** Repo-relative directories the agent may Write/Edit inside. */
  writableDirs?: string[];
  /** If set, Read/Glob/Grep may only look inside these repo-relative paths (keeps answer keys out of reach). */
  readableDirs?: string[];
  /** Bash commands must start with one of these prefixes (after trimming). */
  bashPrefixes?: string[];
  /** Extra per-tool checks; return a deny message or undefined. Async checks may ask a human. */
  checks?: Record<string, (input: Record<string, unknown>) => Promise<PermissionResult | undefined> | PermissionResult | undefined>;
}

const inside = (path: string, dirs: string[]) => {
  const rel = relative(process.cwd(), resolve(path));
  return dirs.some((d) => rel === d || rel.startsWith(d.replace(/\/$/, '') + '/'));
};
const deny = (message: string): PermissionResult => ({ behavior: 'deny', message });
const SHELL_META = /[;&|`$<>]|\b(rm|curl|wget|git\s+push|npm\s+publish)\b/;

export function canUseToolFor(policy: StagePolicy): CanUseTool {
  return async (toolName, input) => {
    const custom = policy.checks?.[toolName];
    if (custom) { const r = await custom(input); if (r) return r; }

    if ((toolName === 'Read' || toolName === 'Glob' || toolName === 'Grep') && policy.readableDirs) {
      const target = String(input.file_path ?? input.path ?? '');
      if (!target) return deny(`${toolName} needs an explicit path inside: ${policy.readableDirs.join(', ')}`);
      return inside(target, policy.readableDirs) ? { behavior: 'allow', updatedInput: input } : deny(`${toolName} is limited to: ${policy.readableDirs.join(', ')}`);
    }
    if (toolName === 'Write' || toolName === 'Edit' || toolName === 'MultiEdit') {
      const file = String(input.file_path ?? '');
      const rel = relative(process.cwd(), resolve(file));
      const ok = inside(file, policy.writableDirs ?? []);
      return ok ? { behavior: 'allow', updatedInput: input } : deny(`${toolName} outside allowed dirs (${(policy.writableDirs ?? []).join(', ') || 'none'}): ${rel}`);
    }
    if (toolName === 'Bash') {
      const cmd = String(input.command ?? '').trim();
      if (SHELL_META.test(cmd)) return deny('Shell operators and network/destructive commands are not allowed in this stage.');
      const ok = (policy.bashPrefixes ?? []).some((p) => cmd.startsWith(p));
      return ok ? { behavior: 'allow', updatedInput: input } : deny(`Only these commands are allowed: ${(policy.bashPrefixes ?? []).join(' | ') || 'none'}`);
    }
    if (custom) return { behavior: 'allow', updatedInput: input };
    return deny(`${toolName} is not permitted in this stage.`);
  };
}

/**
 * The same policy, enforced as a PreToolUse hook. Claude Code auto-approves read-only tools
 * (Read/Glob/Grep inside the working directory, and read-only Bash such as `cat`), and canUseTool
 * is never asked about those. A PreToolUse hook runs before every call, auto-approved or not.
 * Found the hard way during the first eval run: see docs/case-study.md.
 */
export function policyHooks(policy: StagePolicy): HookCallbackMatcher[] {
  const check = canUseToolFor({ readableDirs: policy.readableDirs, writableDirs: policy.writableDirs, bashPrefixes: policy.bashPrefixes });
  return [{
    matcher: 'Read|Glob|Grep|Bash|Write|Edit|MultiEdit|NotebookEdit',
    onFailure: 'block',
    hooks: [async (input) => {
      const i = input as PreToolUseHookInput;
      const isRead = ['Read', 'Glob', 'Grep'].includes(i.tool_name);
      if (isRead && !policy.readableDirs) return {}; // no read limit for this stage
      const r = await check(i.tool_name, (i.tool_input ?? {}) as Record<string, unknown>,
        { signal: new AbortController().signal, toolUseID: i.tool_use_id, requestId: i.tool_use_id } as Parameters<CanUseTool>[2]);
      if (r && r.behavior === 'deny') {
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.message } };
      }
      return {};
    }],
  }];
}
