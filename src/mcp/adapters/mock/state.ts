// Tiny JSON-file store so mock Xray/Jira/GitHub Actions keep state across pipeline stages and processes.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const MOCK_DIR = process.env.QA_MOCK_DIR ?? join(process.cwd(), '.qa-mock');

interface State {
  counters: Record<string, number>;
  xrayTests: { key: string; storyKey: string; summary: string; steps: unknown[] }[];
  executions: { key: string; storyKey?: string; tests: { name: string; status: string }[] }[];
  bugs: { key: string; summary: string; description: string; linkedStoryKey?: string }[];
}

const file = () => join(MOCK_DIR, 'state.json');

export function load(): State {
  if (!existsSync(file())) return { counters: {}, xrayTests: [], executions: [], bugs: [] };
  return JSON.parse(readFileSync(file(), 'utf8')) as State;
}

export function save(s: State) {
  mkdirSync(MOCK_DIR, { recursive: true });
  writeFileSync(file(), JSON.stringify(s, null, 2));
}

/** nextKey(s, 'DEMO-T', 10) -> DEMO-T10, DEMO-T11, ... */
export function nextKey(s: State, prefix: string, start = 1): string {
  const n = (s.counters[prefix] ?? start - 1) + 1;
  s.counters[prefix] = n;
  return `${prefix}${n}`;
}
