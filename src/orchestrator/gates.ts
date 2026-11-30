// Human approval gates. Every write to an external system (Xray, Jira, GitHub) and every heal
// stops here. A model can propose; only a person can approve.
import { createInterface } from 'node:readline/promises';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type GateDecision = { approved: true; note?: string } | { approved: false; reason: string };

export interface GateOptions {
  /** Auto-approve without asking (mock mode demos and evals only). Never auto-approves when `requireNote`. */
  autoApprove: boolean;
  auditLog: string;
}

let opts: GateOptions = { autoApprove: false, auditLog: 'runs/gates.log' };
export const configureGates = (o: GateOptions) => { opts = o; };

/**
 * Show what is about to happen and ask. `requireNote` forces the approver to type a reason
 * (used when the assertion guard flags a heal), and that reason goes into the audit log and report.
 */
export async function gate(title: string, details: string, { requireNote = false } = {}): Promise<GateDecision> {
  const banner = `\n${'━'.repeat(72)}\n⛔ APPROVAL NEEDED: ${title}\n${'━'.repeat(72)}\n${details}\n`;
  process.stdout.write(banner);
  let decision: GateDecision;
  if (opts.autoApprove && !requireNote) {
    decision = { approved: true, note: 'auto-approved (--yes, mock mode)' };
    process.stdout.write('→ auto-approved (--yes)\n');
  } else if (opts.autoApprove && requireNote) {
    decision = { approved: false, reason: 'guard findings cannot be auto-approved' };
    process.stdout.write('→ REJECTED automatically: guard findings need a human with a written reason\n');
  } else if (!process.stdin.isTTY) {
    decision = { approved: false, reason: 'no interactive terminal to ask for approval' };
    process.stdout.write('→ REJECTED: not a TTY\n');
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ans = (await rl.question(requireNote ? 'Approve anyway? Type a reason to approve, or press Enter to reject: ' : 'Approve? [y/N] ')).trim();
    rl.close();
    if (requireNote) decision = ans ? { approved: true, note: ans } : { approved: false, reason: 'rejected by reviewer' };
    else decision = /^y(es)?$/i.test(ans) ? { approved: true } : { approved: false, reason: 'rejected by reviewer' };
  }
  mkdirSync(dirname(opts.auditLog), { recursive: true });
  appendFileSync(opts.auditLog, JSON.stringify({ at: new Date().toISOString(), title, ...decision }) + '\n');
  return decision;
}
