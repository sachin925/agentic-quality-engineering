// Jira Cloud REST v3. Auth: account email + API token (https://id.atlassian.com/manage-profile/security/api-tokens).
import type { JiraAdapter } from '../types.js';
import { basic, http, requireEnv } from './http.js';

const base = () => requireEnv('JIRA_BASE_URL').replace(/\/$/, '');
const headers = () => ({
  Authorization: basic(requireEnv('JIRA_EMAIL'), requireEnv('JIRA_API_TOKEN')),
  Accept: 'application/json',
  'Content-Type': 'application/json',
});

/** Flattens Atlassian Document Format to plain text, keeping list items and paragraphs on their own lines. */
export function adfToText(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const inner = (node.content ?? []).map(adfToText).join('');
  switch (node.type) {
    case 'paragraph': case 'heading': return `${inner}\n`;
    case 'listItem': return `- ${inner.trim()}\n`;
    case 'orderedList': return (node.content ?? []).map((li: any, i: number) => `${i + 1}. ${adfToText(li).replace(/^- /, '').trim()}\n`).join('');
    default: return inner;
  }
}

const textToAdf = (text: string) => ({
  type: 'doc', version: 1,
  content: text.split(/\n{2,}/).map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })),
});

export const liveJira: JiraAdapter = {
  async getIssue(key) {
    const i = await http<any>(`${base()}/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,description,status,labels,issuetype`, { headers: headers() });
    return {
      key: i.key, summary: i.fields.summary, description: adfToText(i.fields.description).trim(),
      status: i.fields.status?.name ?? '', labels: i.fields.labels ?? [], issueType: i.fields.issuetype?.name ?? '',
    };
  },
  async search(jql, max = 20) {
    const r = await http<any>(`${base()}/rest/api/3/search/jql`, {
      method: 'POST', headers: headers(), body: JSON.stringify({ jql, maxResults: max, fields: ['summary', 'status'] }),
    });
    return (r.issues ?? []).map((i: any) => ({ key: i.key, summary: i.fields.summary, status: i.fields.status?.name ?? '' }));
  },
  async createBug(input) {
    const project = requireEnv('JIRA_PROJECT_KEY');
    const created = await http<any>(`${base()}/rest/api/3/issue`, {
      method: 'POST', headers: headers(),
      body: JSON.stringify({ fields: {
        project: { key: project }, issuetype: { name: process.env.JIRA_BUG_TYPE ?? 'Bug' },
        summary: input.summary, description: textToAdf(input.description), labels: input.labels ?? ['qa-agent'],
      } }),
    });
    if (input.linkedStoryKey) {
      await http(`${base()}/rest/api/3/issueLink`, {
        method: 'POST', headers: headers(),
        body: JSON.stringify({ type: { name: process.env.JIRA_BUG_LINK_TYPE ?? 'Relates' }, inwardIssue: { key: created.key }, outwardIssue: { key: input.linkedStoryKey } }),
        expect: 'text',
      });
    }
    return { key: created.key, url: `${base()}/browse/${created.key}` };
  },
};
