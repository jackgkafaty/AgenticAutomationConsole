import { describe, expect, it } from 'vitest';
import { latestRun, runModelName } from './runState';

describe('latestRun', () => {
  it('shows a run still going over one that finished later, since GitHub lists runs by when they last changed', () => {
    // The order GitHub returned for the Vuln Management automation: the finished run first, as it changed last.
    const listed = [
      { id: 'ec96a814', state: 'completed', created_at: '2026-12-07T23:06:04.392304001Z' },
      { id: 'efac1afd', state: 'in_progress', created_at: '2026-12-07T23:28:14.245359631Z' },
    ];

    expect(latestRun(listed)?.id).toBe('efac1afd');
    expect(latestRun([listed[0], { ...listed[1], state: 'failed' }])?.id).toBe('efac1afd');
    expect(latestRun([])).toBeUndefined();
  });
});

describe('runModelName', () => {
  it('names the model a session reports with its agent prefix', () => {
    expect(runModelName('sweagent-capi:gpt-6.1-sol')).toBe('GPT-6.1 Sol');
    expect(runModelName(undefined)).toBeUndefined();
  });
});
