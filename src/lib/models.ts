import type { ModelPolicies, ModelPolicyState } from '../api/types';

export type ReasoningLevel = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export const REASONING_LABELS: Record<ReasoningLevel, string> = {
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};

export interface ModelOption {
  id: string;
  name: string;
  provider: string;
  /** Empty when the model doesn't support configurable reasoning. */
  reasoning: readonly ReasoningLevel[];
}

const STANDARD: readonly ReasoningLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const WITH_NONE: readonly ReasoningLevel[] = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const FIXED: readonly ReasoningLevel[] = [];

/**
 * Models GitHub lists for Copilot cloud agent. Only models in GitHub's configurable-reasoning table get levels.
 * - https://docs.github.com/en/enterprise-cloud@latest/copilot/how-tos/use-copilot-agents/cloud-agent/changing-the-ai-model
 * - https://docs.github.com/en/enterprise-cloud@latest/copilot/reference/ai-models/supported-models#models-with-extended-capabilities
 */
export const CLOUD_AGENT_MODELS: readonly ModelOption[] = [
  { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', provider: 'Anthropic', reasoning: STANDARD },
  { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5', provider: 'Anthropic', reasoning: STANDARD },
  { id: 'claude-haiku-5.5', name: 'Claude Haiku 5.5', provider: 'Anthropic', reasoning: STANDARD },
  { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', provider: 'Anthropic', reasoning: FIXED },
  { id: 'gemini-4-argon', name: 'Gemini 4 Argon', provider: 'Google', reasoning: FIXED },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', provider: 'Google', reasoning: FIXED },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'Google', reasoning: FIXED },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', provider: 'Google', reasoning: FIXED },
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', provider: 'Google', reasoning: FIXED },
  { id: 'mai-code-2', name: 'MAI Code 2', provider: 'Microsoft', reasoning: STANDARD },
  { id: 'mai-code-2-flash', name: 'MAI Code 2 Flash', provider: 'Microsoft', reasoning: STANDARD },
  { id: 'mai-code-1.1-flash', name: 'MAI Code 1.1 Flash', provider: 'Microsoft', reasoning: FIXED },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', provider: 'OpenAI', reasoning: STANDARD },
  { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', provider: 'OpenAI', reasoning: STANDARD },
  { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', provider: 'OpenAI', reasoning: STANDARD },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', provider: 'OpenAI', reasoning: STANDARD },
  { id: 'gpt-6-sol', name: 'GPT-6 Sol', provider: 'OpenAI', reasoning: WITH_NONE },
  { id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'OpenAI', reasoning: WITH_NONE },
  { id: 'gpt-6-astra', name: 'GPT-6 Astra', provider: 'OpenAI', reasoning: STANDARD },
  { id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol', provider: 'OpenAI', reasoning: WITH_NONE },
  { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', provider: 'OpenAI', reasoning: WITH_NONE },
  { id: 'grok-4.7', name: 'Grok 4.7', provider: 'xAI', reasoning: FIXED },
  { id: 'grok-4.6', name: 'Grok 4.6', provider: 'xAI', reasoning: FIXED },
  { id: 'grok-4.5', name: 'Grok 4.5', provider: 'xAI', reasoning: FIXED },
];

const normalizeName = (value: string) => value.toLowerCase().replace(/[^a-z0-9.]+/g, '');

function isAllowed(state: ModelPolicyState, defaultState: string | undefined): boolean {
  return state === 'enabled' || (state === 'delegate_to_default' && defaultState === 'enabled');
}

/** Cloud agent models that the organization's effective model policy enables. */
export function modelsAllowedByPolicy(policies: ModelPolicies): ModelOption[] {
  const defaultState = policies.default_availability?.policy_state;
  const allowed = policies.models.filter((model) => isAllowed(model.policy_state, defaultState));
  const ids = new Set(allowed.map((model) => model.model_name.toLowerCase()));
  const names = new Set(allowed.map((model) => normalizeName(model.display_name)));
  return CLOUD_AGENT_MODELS.filter((model) => ids.has(model.id) || names.has(normalizeName(model.name)));
}

export function findModel(options: readonly ModelOption[], id: string): ModelOption | undefined {
  const wanted = id.toLowerCase();
  return options.find((model) => model.id === wanted) ?? CLOUD_AGENT_MODELS.find((model) => model.id === wanted);
}

export function reasoningLabel(level: string): string {
  return REASONING_LABELS[level as ReasoningLevel] ?? level;
}
