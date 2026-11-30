import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { JiraAdapter, JiraIssue } from '../types.js';
import { load, save, nextKey } from './state.js';

const FIXTURES = join(process.cwd(), 'fixtures', 'jira');

export const mockJira: JiraAdapter = {
  async getIssue(key) {
    try {
      return JSON.parse(await readFile(join(FIXTURES, `${key}.json`), 'utf8')) as JiraIssue;
    } catch {
      const bug = load().bugs.find((b) => b.key === key);
      if (bug) return { key, summary: bug.summary, description: bug.description, status: 'Open', labels: ['qa-agent'], issueType: 'Bug' };
      throw new Error(`Issue ${key} does not exist (mock fixtures: ${FIXTURES})`);
    }
  },
  async search(jql, max = 20) {
    // The mock supports only "key in (...)" and plain substring matching on the summary.
    const files = (await readdir(FIXTURES)).filter((f) => f.endsWith('.json'));
    const issues = await Promise.all(files.map(async (f) => JSON.parse(await readFile(join(FIXTURES, f), 'utf8')) as JiraIssue));
    const inList = /key\s+in\s*\(([^)]*)\)/i.exec(jql)?.[1]?.split(',').map((s) => s.trim().replace(/["']/g, ''));
    const text = /text\s*~\s*["']([^"']+)["']/i.exec(jql)?.[1]?.toLowerCase();
    return issues
      .filter((i) => (!inList || inList.includes(i.key)) && (!text || i.summary.toLowerCase().includes(text)))
      .slice(0, max)
      .map(({ key, summary, status }) => ({ key, summary, status }));
  },
  async createBug(input) {
    const s = load();
    const key = nextKey(s, 'DEMO-', 500);
    s.bugs.push({ key, summary: input.summary, description: input.description, linkedStoryKey: input.linkedStoryKey });
    save(s);
    return { key, url: `mock://jira/browse/${key}` };
  },
};
