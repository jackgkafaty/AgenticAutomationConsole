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

/** A tool Copilot says the improved prompt needs, with its reason. */
export interface SuggestedTool {
  id: string;
  reason: string;
}

export interface ImprovedPrompt {
  prompt: string;
  /** Tools the improved prompt needs that the automation doesn't have yet. */
  suggestedTools: SuggestedTool[];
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

/**
 * Asks Copilot to rewrite an automation prompt so the cloud agent can follow it reliably, with the signed-in token,
 * and to name the listed tools the rewrite needs that aren't enabled yet. Each call uses AI credits from the token
 * owner's Copilot plan.
 */
export async function improvePrompt(
  client: GitHubClient,
  input: { prompt: string; name: string; tools: ToolChoice[] },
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
    model: typeof record.model === 'string' ? record.model : undefined,
    aiCredits: typeof record.aiCredits === 'number' && Number.isFinite(record.aiCredits) ? record.aiCredits : undefined,
  };
}
