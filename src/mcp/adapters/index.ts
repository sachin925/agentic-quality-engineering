import type { Adapters } from './types.js';
import { mockJira } from './mock/jira.js';
import { mockXray } from './mock/xray.js';
import { mockJenkins } from './mock/jenkins.js';
import { liveJira } from './live/jira.js';
import { liveXray } from './live/xray.js';
import { liveJenkins } from './live/jenkins.js';

export function getAdapters(mode = process.env.QA_MODE ?? 'mock'): Adapters {
  if (mode === 'live') return { mode: 'live', jira: liveJira, xray: liveXray, jenkins: liveJenkins };
  if (mode !== 'mock') throw new Error(`QA_MODE must be mock or live, got ${mode}`);
  return { mode: 'mock', jira: mockJira, xray: mockXray, jenkins: mockJenkins };
}
