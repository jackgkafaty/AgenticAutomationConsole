import { describe, expect, it } from 'vitest';
import { buildCreatePayload, buildUpdatePayload, createEmptyDraft, draftFromAutomation } from './draft';

const draft = {
  ...createEmptyDraft(),
  name: ' Nightly triage ',
  prompt: 'Label new issues.',
  triggers: { interval: { cadence: ['hourly'], minute_utc: 15, hour_utc: 3 }, issue_opened: { query: '' } },
  model: 'gpt-6.2-sol',
  reasoningEffort: 'high',
};

describe('buildCreatePayload', () => {
  it('trims the name, drops empty and inapplicable trigger fields, and keeps the prompt verbatim', () => {
    expect(buildCreatePayload(draft)).toEqual({
      name: 'Nightly triage',
      prompt: 'Label new issues.',
      enabled: true,
      type: 'shared',
      // Hourly schedules can't carry hour or minute anchors.
      triggers: { interval: { cadence: ['hourly'] }, issue_opened: {} },
      model: 'gpt-6.2-sol',
      reasoning_effort: 'high',
    });
  });

  it('omits reasoning effort when Auto picks the model', () => {
    expect(buildCreatePayload({ ...draft, model: '' })).not.toHaveProperty('reasoning_effort');
  });
});

describe('buildUpdatePayload', () => {
  it('sends only changed fields and clears overrides with empty strings', () => {
    const original = draftFromAutomation({
      id: 'a1',
      name: 'Nightly triage',
      prompt: 'Label new issues.',
      model: 'gpt-6.2-sol',
      reasoning_effort: 'high',
      tools: ['b', 'a'],
      require_actor_write_permission: true,
    });
    expect(buildUpdatePayload(original, { ...original, tools: ['a', 'b'] })).toEqual({});
    expect(buildUpdatePayload(original, { ...original, model: '', reasoningEffort: 'high', enabled: false })).toEqual({
      enabled: false,
      model: '',
      reasoning_effort: '',
    });
  });
});
