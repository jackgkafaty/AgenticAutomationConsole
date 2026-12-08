import { describe, expect, it } from 'vitest';
import { directCheckSummary } from './directCheckSummary';

const complete = { total: 4044, checked: 4044, failed: 0, firstFailure: null, stoppedBy: null, skipped: 320, found: 4032 };

describe('directCheckSummary', () => {
  it('says every eligible repository was checked only when each one was', () => {
    expect(directCheckSummary(complete)).toEqual({
      tone: 'info',
      text: 'So all 4,044 eligible repositories were checked directly: 4,032 automations of yours. The other 320 aren’t eligible, because they’re public, archived, disabled, or read-only for you, so they weren’t checked.',
    });
  });

  it('says automations may be missing where a check failed twice, naming the first', () => {
    const summary = directCheckSummary({ ...complete, failed: 2, firstFailure: 'org/a: GitHub had a problem (HTTP 502).', found: 4030 });
    expect(summary.tone).toBe('warning');
    expect(summary.text).toContain('4,030 automations of yours, but 2 couldn’t be checked, even on a second try');
    expect(summary.text).toContain('For example, org/a: GitHub had a problem (HTTP 502).');
    expect(summary.text).not.toContain('all 4,044');
  });

  it('says where checking stopped instead of claiming every repository was checked', () => {
    const summary = directCheckSummary({ ...complete, checked: 1200, stoppedBy: 'GitHub rejected the token.', found: 1190 });
    expect(summary.tone).toBe('warning');
    expect(summary.text).toContain('checking stopped after 1,200 of 4,044: GitHub rejected the token.');
    expect(summary.text).toContain('1,190 automations of yours found so far');
    expect(summary.text).not.toContain('all 4,044');
  });
});
