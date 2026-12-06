import { describe, expect, it } from 'vitest';
import { createEmptyDraft, describeChanges } from './draft';

describe('describeChanges', () => {
  it('spells out a change to what a trigger’s runs may write', () => {
    const before = { ...createEmptyDraft(), triggers: { issue_opened: { query: 'is:open', write_scope: 'repository' } } };
    const after = { ...before, triggers: { issue_opened: { query: 'is:open' } } };

    const rows = describeChanges(before, after, { triggerTitle: () => 'Issue opened', models: [] });

    expect(rows).toEqual([
      {
        field: 'Issue opened: Configured tools can change',
        before: 'Anything in this repository',
        after: 'Triggering item only (default)',
      },
    ]);
  });
});
