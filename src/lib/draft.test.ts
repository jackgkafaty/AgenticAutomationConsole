import { describe, expect, it } from 'vitest';
import {
  type AutomationDraft,
  buildUpdatePayload,
  createEmptyDraft,
  describeChanges,
  editConflicts,
  restrictionsBetween,
  validateDraft,
  withRestrictions,
} from './draft';
import { CLOUD_AGENT_MODELS } from './models';

const draftWith = (fields: Partial<AutomationDraft>): AutomationDraft => ({ ...createEmptyDraft(), name: 'Triage', prompt: 'Label new issues', ...fields });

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

describe('buildUpdatePayload', () => {
  const original = draftWith({
    triggers: { issue_opened: { query: 'is:open', write_scope: 'repository' }, issue_labeled: { labels: ['bug'] } },
    tools: ['create_issue', 'create_pull_request'],
  });

  it('keeps a narrower write scope someone else saved after the editor opened, when changing another trigger', () => {
    const next = { ...original, triggers: { ...original.triggers, issue_labeled: { labels: ['bug', 'security'] } } };
    const latest = { ...original, triggers: { ...original.triggers, issue_opened: { query: 'is:open' } } };

    expect(editConflicts(original, next, latest)).toEqual([]);
    expect(buildUpdatePayload(original, next, latest)).toEqual({
      triggers: { issue_opened: { query: 'is:open' }, issue_labeled: { labels: ['bug', 'security'] } },
    });
  });

  it('keeps a tool someone else removed off, while adding this edit’s tool', () => {
    const next = { ...original, tools: [...original.tools, 'add_comment'] };
    const latest = { ...original, tools: ['create_issue'] };

    expect(buildUpdatePayload(original, next, latest)).toEqual({ tools: ['create_issue', 'add_comment'] });
  });

  it('stops where both changed the same setting', () => {
    const next = { ...original, triggers: { ...original.triggers, issue_opened: { query: 'is:open', write_scope: 'trigger' } } };
    const latest = { ...original, triggers: { ...original.triggers, issue_opened: { query: 'is:open label:bug', write_scope: 'repository' } } };
    const removedMeanwhile = { ...original, triggers: { issue_labeled: { labels: ['bug'] } } };

    expect(editConflicts(original, next, { ...latest, triggers: { ...latest.triggers, issue_opened: { query: 'is:open' } } })).toEqual([
      'triggers.issue_opened.write_scope',
    ]);
    expect(editConflicts(original, next, latest)).toEqual([]);
    expect(editConflicts(original, next, removedMeanwhile)).toEqual(['triggers.issue_opened']);
  });
});

describe('withRestrictions', () => {
  it('makes again what someone else took away or narrowed, and never widens anything', () => {
    const before = draftWith({
      triggers: { issue_opened: { query: 'is:open', write_scope: 'repository', allow_copilot_triggers: true }, issue_labeled: { labels: ['bug'] } },
      tools: ['create_issue', 'create_pull_request'],
    });
    const theirs = { ...before, enabled: false, tools: ['create_issue'], triggers: { issue_opened: { query: 'is:open' } } };
    const restrictions = restrictionsBetween(before, theirs);
    // This save put the old triggers and tools back, and someone has since turned the automation off themselves.
    const current = { ...before, enabled: false, triggers: { ...before.triggers, issue_opened: { query: 'is:open label:bug', write_scope: 'repository' } } };

    const { draft, applied } = withRestrictions(current, restrictions);

    expect(restrictionsBetween(theirs, before)).toEqual([]);
    expect(draft.triggers).toEqual({ issue_opened: { query: 'is:open label:bug' } });
    expect(draft.tools).toEqual(['create_issue']);
    expect(applied.map((restriction) => restriction.kind)).toEqual(['trigger-setting', 'trigger', 'tool']);
  });
});
