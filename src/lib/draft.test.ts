import { describe, expect, it } from 'vitest';
import { createEmptyDraft, describeChanges, validateDraft } from './draft';
import { CLOUD_AGENT_MODELS } from './models';

describe('validateDraft', () => {
  it('blocks a model the organization’s policy disables', () => {
    const draft = { ...createEmptyDraft(), name: 'Triage', prompt: 'Label new issues', model: 'gpt-6.2-sol' };
    const disabledModels = CLOUD_AGENT_MODELS.filter((model) => model.id === 'gpt-6.2-sol');

    const result = validateDraft(draft, { triggerDefinitions: null, models: [], disabledModels, requireKnownTriggers: false });

    expect(result.model).toBe('GPT-6.2 Sol is disabled by your organization’s model policy. Choose another model.');
    expect(result.count).toBe(1);
  });
});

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
