import type { EnterpriseModelPolicies, ModelPolicies, ModelPolicyState } from '../api/types';

export type ReasoningLevel = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** GitHub's wording for each reasoning effort in its automation form. */
export const REASONING_LABELS: Record<ReasoningLevel, string> = {
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
};

export const REASONING_DESCRIPTIONS: Record<ReasoningLevel, string> = {
  none: 'No reasoning for the simplest tasks',
  low: 'Faster responses for simpler tasks',
  medium: 'Balanced reasoning for most tasks',
  high: 'More reasoning for complex tasks',
  xhigh: 'Extended reasoning for harder tasks',
  max: 'Maximum reasoning for the hardest tasks',
};

export type ModelCategory = 'lightweight' | 'versatile' | 'powerful';

/** The groups in GitHub's model picker, in its order. */
export const MODEL_CATEGORIES: readonly { id: ModelCategory; label: string }[] = [
  { id: 'lightweight', label: 'Fast and cost-efficient' },
  { id: 'versatile', label: 'Versatile and highly intelligent' },
  { id: 'powerful', label: 'Most powerful at complex tasks' },
];

/** Cost per 1M tokens in AI credits, where 1 credit is $0.01 USD. */
export interface ModelPricing {
  input: number;
  cachedInput: number;
  output: number;
}

export interface ModelOption {
  id: string;
  name: string;
  provider: string;
  category: ModelCategory;
  /** Empty when the model doesn't support configurable reasoning. */
  reasoning: readonly ReasoningLevel[];
  pricing: ModelPricing;
  /** When a listed price is promotional, how long it lasts, in GitHub's words. */
  promotion?: string;
  /** The largest context window GitHub's model picker reports, in tokens. */
  maxContext?: number;
}

const STANDARD: readonly ReasoningLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const WITH_NONE: readonly ReasoningLevel[] = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const UP_TO_XHIGH: readonly ReasoningLevel[] = ['low', 'medium', 'high', 'xhigh'];
const UP_TO_HIGH: readonly ReasoningLevel[] = ['low', 'medium', 'high'];
const FIXED: readonly ReasoningLevel[] = [];

const price = (input: number, cachedInput: number, output: number): ModelPricing => ({ input, cachedInput, output });

/**
 * Models GitHub offers for Copilot cloud agent, in the order and groups of GitHub's own model picker. Reasoning levels
 * and max context match that picker; categories of models it doesn't list, and every price (default tier), come from
 * GitHub's pricing page.
 * - https://docs.github.com/en/enterprise-cloud@latest/copilot/how-tos/use-copilot-agents/cloud-agent/changing-the-ai-model
 * - https://docs.github.com/en/enterprise-cloud@latest/copilot/reference/copilot-billing/models-and-pricing#pricing-tables
 */
export const CLOUD_AGENT_MODELS: readonly ModelOption[] = [
  { id: 'mai-code-2-flash', name: 'MAI Code 2 Flash', provider: 'Microsoft', category: 'lightweight', reasoning: STANDARD, pricing: price(5, 0.5, 25), promotion: 'until May 17, 2027', maxContext: 1_050_000 },
  { id: 'mai-code-1.1-flash', name: 'MAI-Code-1.1-Flash', provider: 'Microsoft', category: 'lightweight', reasoning: UP_TO_HIGH, pricing: price(20, 2, 120), maxContext: 256_000 },
  { id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'OpenAI', category: 'lightweight', reasoning: WITH_NONE, pricing: price(10, 1, 50), maxContext: 1_000_000 },
  { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', provider: 'OpenAI', category: 'lightweight', reasoning: WITH_NONE, pricing: price(20, 2, 120), maxContext: 1_050_000 },
  { id: 'claude-haiku-5.5', name: 'Claude Haiku 5.5', provider: 'Anthropic', category: 'lightweight', reasoning: STANDARD, pricing: price(10, 1, 50), maxContext: 1_000_000 },
  { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', provider: 'Anthropic', category: 'lightweight', reasoning: FIXED, pricing: price(100, 10, 500), maxContext: 200_000 },
  { id: 'grok-4.7', name: 'Grok 4.7', provider: 'xAI', category: 'versatile', reasoning: UP_TO_XHIGH, pricing: price(200, 50, 600), maxContext: 500_000 },
  { id: 'grok-4.6', name: 'Grok 4.6', provider: 'xAI', category: 'versatile', reasoning: UP_TO_XHIGH, pricing: price(200, 50, 600), maxContext: 500_000 },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', provider: 'OpenAI', category: 'versatile', reasoning: STANDARD, pricing: price(100, 5, 500), maxContext: 1_000_000 },
  { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5', provider: 'Anthropic', category: 'versatile', reasoning: STANDARD, pricing: price(200, 10, 1000), maxContext: 1_000_000 },
  { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', provider: 'Anthropic', category: 'versatile', reasoning: STANDARD, pricing: price(200, 20, 1000), maxContext: 1_000_000 },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'Google', category: 'versatile', reasoning: FIXED, pricing: price(150, 7.5, 750) },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', provider: 'Google', category: 'versatile', reasoning: FIXED, pricing: price(300, 15, 1500) },
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', provider: 'Google', category: 'versatile', reasoning: FIXED, pricing: price(75, 7.5, 375), promotion: 'through December 31, 2026' },
  { id: 'mai-code-2', name: 'MAI Code 2', provider: 'Microsoft', category: 'powerful', reasoning: STANDARD, pricing: price(50, 2.5, 250), promotion: 'until May 17, 2027', maxContext: 1_050_000 },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', provider: 'OpenAI', category: 'powerful', reasoning: STANDARD, pricing: price(200, 10, 1000), maxContext: 1_050_000 },
  { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', provider: 'OpenAI', category: 'powerful', reasoning: STANDARD, pricing: price(800, 40, 4000), maxContext: 1_050_000 },
  { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', provider: 'OpenAI', category: 'powerful', reasoning: STANDARD, pricing: price(200, 10, 1000), maxContext: 1_050_000 },
  { id: 'gpt-6-sol', name: 'GPT-6 Sol', provider: 'OpenAI', category: 'powerful', reasoning: WITH_NONE, pricing: price(200, 20, 1000), maxContext: 1_000_000 },
  { id: 'gpt-6-astra', name: 'GPT-6 Astra', provider: 'OpenAI', category: 'powerful', reasoning: STANDARD, pricing: price(1000, 100, 5000), maxContext: 1_050_000 },
  { id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol', provider: 'OpenAI', category: 'powerful', reasoning: WITH_NONE, pricing: price(400, 40, 2000), maxContext: 1_050_000 },
  { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', provider: 'Anthropic', category: 'powerful', reasoning: STANDARD, pricing: price(400, 20, 2000), maxContext: 1_000_000 },
  { id: 'gemini-4-argon', name: 'Gemini 4 Argon', provider: 'Google', category: 'powerful', reasoning: FIXED, pricing: price(400, 20, 2000) },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', provider: 'Google', category: 'powerful', reasoning: FIXED, pricing: price(400, 20, 2000) },
];

/** GitHub's name for letting the platform pick the model, which the API does when `model` is omitted. */
export const AUTO_MODEL_NAME = 'Copilot Fusion';

// A model that follows default availability takes its state. One with no policy that default availability doesn't
// cover ("unconfigured") is disabled, as GitHub documents.
function isAllowed(state: ModelPolicyState, defaultState: string | undefined): boolean {
  return state === 'enabled' || (state === 'delegate_to_default' && defaultState === 'enabled');
}

/** A model a Copilot model policy lists, by the exact name GitHub uses for it, and whether the policy enables it. */
export interface PolicyModel {
  name: string;
  enabled: boolean;
}

/** The organization's effective model policy, model by model. */
export function organizationPolicyModels(policies: ModelPolicies): PolicyModel[] {
  const defaultState = policies.default_availability?.policy_state;
  return policies.models.map((model) => ({ name: model.model_name, enabled: isAllowed(model.policy_state, defaultState) }));
}

/**
 * The enterprise's model policy, model by model, where it sets model policy through enterprise teams. Only a model it
 * enables, directly or through an enabled default, counts as enabled: one it leaves to its enterprise teams depends on
 * teams the console can't see, so it isn't offered.
 */
export function enterprisePolicyModels(policies: EnterpriseModelPolicies): PolicyModel[] {
  const defaultEnabled = policies.default_availability?.policy_state === 'enabled';
  return policies.models.map((model) => ({
    name: model.model_name,
    enabled: model.policy_state === 'enabled' || (model.policy_state === 'delegate_to_default' && defaultEnabled),
  }));
}

/** The cloud agent models a policy enables, and the ones it disables. */
export interface PolicyModels {
  enabled: ModelOption[];
  disabled: ModelOption[];
}

/**
 * Splits the cloud agent models by a model policy. Only models the policy names exactly are offered, so what's sent is
 * always GitHub's own name. A model the policy doesn't list isn't available to the organization, and one the cloud
 * agent doesn't support, such as an image model, isn't offered either.
 */
export function policyPickerModels(models: readonly PolicyModel[]): PolicyModels {
  const enabled = new Map(models.map((model) => [model.name, model.enabled]));
  const result: PolicyModels = { enabled: [], disabled: [] };
  for (const model of CLOUD_AGENT_MODELS) {
    const state = enabled.get(model.id);
    if (state === true) result.enabled.push(model);
    else if (state === false) result.disabled.push(model);
  }
  return result;
}

export function findModel(options: readonly ModelOption[], id: string): ModelOption | undefined {
  const wanted = id.toLowerCase();
  return options.find((model) => model.id === wanted) ?? CLOUD_AGENT_MODELS.find((model) => model.id === wanted);
}

export function reasoningLabel(level: string): string {
  return REASONING_LABELS[level as ReasoningLevel] ?? level;
}

export function formatCredits(credits: number): string {
  return `${credits.toLocaleString('en-US', { maximumFractionDigits: 3 })} ${credits === 1 ? 'credit' : 'credits'}`;
}

/** Token counts the way GitHub's picker shows them, such as 200k, 1M, and 1.1M. */
export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}
