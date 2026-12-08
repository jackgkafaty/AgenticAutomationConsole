import { describe, expect, it } from 'vitest';
import { recheckingRows } from './inventory';

type Row = { repo: { full_name: string }; ids: string[] };
const row = (full_name: string, ...ids: string[]): Row => ({ repo: { full_name }, ids });

describe('recheckingRows', () => {
  it('lists a repository as before until it is checked again, then only what the check found', () => {
    const before = [row('org/a', '1', '2'), row('org/b', '3')];
    expect(recheckingRows([], before)).toEqual(before);

    // org/a is checked: 2 is gone and 4 is new. Names match in any case.
    expect(recheckingRows([row('ORG/A', '1', '4')], before)).toEqual([row('ORG/A', '1', '4'), row('org/b', '3')]);
  });
});
