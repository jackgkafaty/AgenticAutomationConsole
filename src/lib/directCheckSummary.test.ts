import { describe, expect, it } from 'vitest';
import { directCheckSummary } from './directCheckSummary';

const complete = { total: 4044, checked: 4044, failed: 0, firstFailure: null, stoppedBy: null, skipped: 320, found: 4032 };

describe('directCheckSummary', () => {
  it('says every eligible repository was checked only when each one was', () => {
    expect(directCheckSummary(complete)).toEqual({
      tone: 'success',
      title: 'Checked all 4,044 eligible repositories',
      text: '4,032 automations of yours. The other 320 repositories aren’t eligible, because they’re public, archived, disabled, or read-only for you, so they weren’t checked.',
    });
  });

  it('says automations may be missing where a check failed twice, naming the first', () => {
    const summary = directCheckSummary({ ...complete, failed: 2, firstFailure: 'org/a: GitHub had a problem (HTTP 502).', found: 4030 });
    expect(summary.tone).toBe('warning');
    expect(summary.title).toBe('2 repositories couldn’t be checked');
    expect(summary.text).toContain('may be missing; for example, org/a: GitHub had a problem (HTTP 502).');
  });

  it('says where checking stopped instead of claiming every repository was checked', () => {
    const summary = directCheckSummary({ ...complete, checked: 1200, stoppedBy: 'GitHub rejected the token.', found: 1190 });
    expect(summary).toMatchObject({ tone: 'warning', title: 'Checking stopped early' });
    expect(summary.text).toContain('stopped after 1,200 of 4,044 eligible repositories: GitHub rejected the token.');
  });
});
