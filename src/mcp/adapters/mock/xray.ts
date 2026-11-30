import type { XrayAdapter } from '../types.js';
import { load, save, nextKey } from './state.js';

export const mockXray: XrayAdapter = {
  async createTests(storyKey, tests) {
    const s = load();
    const created = tests.map((t) => {
      // Idempotent: re-running the stage with the same summary reuses the existing test.
      const existing = s.xrayTests.find((x) => x.storyKey === storyKey && x.summary === t.summary);
      if (existing) return { key: existing.key, summary: existing.summary };
      const key = nextKey(s, 'DEMO-T', 10);
      s.xrayTests.push({ key, storyKey, summary: t.summary, steps: t.steps });
      return { key, summary: t.summary };
    });
    save(s);
    return created;
  },
  async importJunit(xml, opts) {
    const s = load();
    const key = nextKey(s, 'DEMO-EX', 1);
    const tests = [...xml.matchAll(/<testcase[^>]*name="([^"]+)"[^>]*?(\/>|>([\s\S]*?)<\/testcase>)/g)].map((m) => ({
      name: m[1],
      status: /<failure/.test(m[3] ?? '') ? 'FAILED' : /<skipped/.test(m[3] ?? '') ? 'SKIPPED' : 'PASSED',
    }));
    s.executions.push({ key, storyKey: opts.storyKey, tests });
    save(s);
    return { executionKey: key };
  },
};
