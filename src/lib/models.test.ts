import { describe, expect, it } from 'vitest';
import { applyModelPolicy } from './models';

const ids = (models: readonly { id: string }[]) => models.map((model) => model.id);

describe('applyModelPolicy', () => {
  it('offers enabled models and grays out disabled, unconfigured, and default-disabled ones', () => {
    const { enabled, disabled } = applyModelPolicy({
      default_availability: { policy_state: 'disabled', editable: true },
      models: [
        { model_name: 'claude-sonnet-5.5', display_name: 'Claude Sonnet 5.5', policy_state: 'enabled' },
        { model_name: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', policy_state: 'disabled' },
        { model_name: 'gemini-4-neon', display_name: 'Gemini 4 Neon', policy_state: 'delegate_to_default' },
        { model_name: 'grok-4.7', display_name: 'Grok 4.7', policy_state: 'unconfigured' },
      ],
    });

    expect(ids(enabled)).toEqual(['claude-sonnet-5.5']);
    expect(ids(disabled)).toEqual(['grok-4.7', 'gemini-4-neon', 'gpt-6.2-sol']);
  });

  it('enables models that follow an enabled default, and leaves out models the policy doesn’t list', () => {
    const { enabled, disabled } = applyModelPolicy({
      default_availability: { policy_state: 'enabled', editable: false },
      models: [{ model_name: 'gemini-4-neon', display_name: 'Gemini 4 Neon', policy_state: 'delegate_to_default' }],
    });

    expect(ids(enabled)).toEqual(['gemini-4-neon']);
    expect(disabled).toEqual([]);
  });
});
