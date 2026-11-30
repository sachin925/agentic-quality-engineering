import type { Adapters } from './types.js';
import { mockJira } from './mock/jira.js';
import { mockXray } from './mock/xray.js';
import { mockActions } from './mock/actions.js';
import { liveJira } from './live/jira.js';
import { liveXray } from './live/xray.js';
import { liveActions } from './live/actions.js';

export function getAdapters(mode = process.env.QA_MODE ?? 'mock'): Adapters {
  if (mode === 'live') return { mode: 'live', jira: liveJira, xray: liveXray, ci: liveActions };
  if (mode !== 'mock') throw new Error(`QA_MODE must be mock or live, got ${mode}`);
  return { mode: 'mock', jira: mockJira, xray: mockXray, ci: mockActions };
}
