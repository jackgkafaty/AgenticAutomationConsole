import { describe, expect, it } from 'vitest';
import { enterprisePolicyModels, organizationPolicyModels, policyPickerModels } from './models';

const ids = (models: readonly { id: string }[]) => models.map((model) => model.id);

describe('policyPickerModels', () => {
  it('offers enabled models and grays out disabled, unconfigured, and default-disabled ones', () => {
    const { enabled, disabled } = policyPickerModels(
      organizationPolicyModels({
        default_availability: { policy_state: 'disabled', editable: true },
        models: [
          { model_name: 'claude-sonnet-5.5', display_name: 'Anthropic Claude Sonnet 5.5', policy_state: 'enabled' },
          { model_name: 'gpt-6.2-sol', display_name: 'OpenAI GPT-6.2 Sol', policy_state: 'disabled' },
          { model_name: 'gemini-4-neon', display_name: 'Google Gemini 4 Neon', policy_state: 'delegate_to_default' },
          { model_name: 'grok-4.7', display_name: 'xAI Grok 4.7', policy_state: 'unconfigured' },
        ],
      }),
    );

    expect(ids(enabled)).toEqual(['claude-sonnet-5.5']);
    expect(ids(disabled)).toEqual(['grok-4.7', 'gemini-4-neon', 'gpt-6.2-sol']);
  });

  it('offers only models the policy names exactly, so what’s sent is always GitHub’s name', () => {
    const { enabled, disabled } = policyPickerModels([
      { name: 'mai-code-2-flash', enabled: true },
      // Same display name, different model name: never mapped onto a known model.
      { name: 'mai-code-2-flash-preview', enabled: true },
      // Not a model the cloud agent supports.
      { name: 'gpt-image-2.5-flare', enabled: true },
    ]);

    expect(ids(enabled)).toEqual(['mai-code-2-flash']);
    expect(disabled).toEqual([]);
  });
});

describe('enterprisePolicyModels', () => {
  it('enables only what the whole enterprise enables, not models it leaves to its enterprise teams', () => {
    const models = enterprisePolicyModels({
      default_availability: { policy_state: 'enabled' },
      models: [
        { model_name: 'gpt-6.2-sol', display_name: 'OpenAI GPT-6.2 Sol', policy_state: 'enabled' },
        { model_name: 'mai-code-2-flash', display_name: 'Microsoft MAI Code 2 Flash', policy_state: 'delegate_to_teams_and_apps' },
        { model_name: 'claude-opus-5.5', display_name: 'Anthropic Claude Opus 5.5', policy_state: 'delegate_to_default' },
        { model_name: 'grok-4.7', display_name: 'xAI Grok 4.7', policy_state: 'disabled' },
      ],
    });

    expect(models).toEqual([
      { name: 'gpt-6.2-sol', enabled: true },
      { name: 'mai-code-2-flash', enabled: false },
      { name: 'claude-opus-5.5', enabled: true },
      { name: 'grok-4.7', enabled: false },
    ]);
  });
});
