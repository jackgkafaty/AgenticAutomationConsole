import { type GitHubClient, UnexpectedResponseError } from './client';

/** A tool the automation can be given, as Copilot reads it when it improves the prompt. */
export interface ToolChoice {
  id: string;
  title: string;
  group: string;
  description: string;
  scope?: 'read' | 'write';
  /** Whether the automation already has the tool. */
  enabled: boolean;
}

/** An event trigger on the automation, and whether its runs can change anything or only the item that started them. */
export interface TriggerChoice {
  id: string;
  title: string;
  writeScope: 'trigger' | 'repository';
}

/** Event triggers whose runs Copilot says must be able to change anything in the repository, and why. */
export interface WriteScopeSuggestion {
  triggers: string[];
  reason: string;
}

/** A tool Copilot says the improved prompt needs, with its reason. */
export interface SuggestedTool {
  id: string;
  reason: string;
}

export interface ImprovedPrompt {
  prompt: string;
  /** Tools the improved prompt needs that the automation doesn't have yet. */
  suggestedTools: SuggestedTool[];
  /** Event triggers limited to what started their runs that the improved prompt needs to change more. */
  writeScope?: WriteScopeSuggestion;
  /** The model Copilot used, as GitHub names it. */
  model?: string;
  /** AI credits the improvement used, when GitHub reported them in full. */
  aiCredits?: number;
}

function suggestedTools(value: unknown): SuggestedTool[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
    return typeof record.id === 'string' && record.id !== ''
      ? [{ id: record.id, reason: typeof record.reason === 'string' ? record.reason : '' }]
      : [];
  });
}

function writeScope(value: unknown): WriteScopeSuggestion | undefined {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const triggers = Array.isArray(record.triggers) ? record.triggers.filter((id): id is string => typeof id === 'string') : [];
  return triggers.length > 0 ? { triggers, reason: typeof record.reason === 'string' ? record.reason : '' } : undefined;
}

/**
 * Asks Copilot, with the signed-in token, to rewrite an automation prompt so the cloud agent can follow it reliably,
 * to name the listed tools the rewrite needs that aren't enabled yet, and to say whether runs started by events must be
 * able to change anything in the repository. Each call uses AI credits from the token owner's Copilot plan.
 */
export async function improvePrompt(
  client: GitHubClient,
  input: { prompt: string; name: string; tools: ToolChoice[]; triggers: TriggerChoice[] },
  signal?: AbortSignal,
): Promise<ImprovedPrompt> {
  const data = await client.copilot<unknown>('/improve-prompt', input, signal);
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  if (typeof record.prompt !== 'string' || record.prompt.trim() === '') {
    throw new UnexpectedResponseError('the improved prompt');
  }
  return {
    prompt: record.prompt,
    suggestedTools: suggestedTools(record.suggestedTools),
    writeScope: writeScope(record.writeScope),
    model: typeof record.model === 'string' ? record.model : undefined,
    aiCredits: typeof record.aiCredits === 'number' && Number.isFinite(record.aiCredits) ? record.aiCredits : undefined,
  };
}
