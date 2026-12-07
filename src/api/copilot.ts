import { type GitHubClient, UnexpectedResponseError } from './client';

export interface ImprovedPrompt {
  prompt: string;
  /** The model Copilot used, as GitHub names it. */
  model?: string;
  /** AI credits the improvement used, when GitHub reported them in full. */
  aiCredits?: number;
}

/**
 * Asks Copilot to rewrite an automation prompt so the cloud agent can follow it reliably, with the signed-in token.
 * Each call uses AI credits from the token owner's Copilot plan.
 */
export async function improvePrompt(
  client: GitHubClient,
  input: { prompt: string; name: string },
  signal?: AbortSignal,
): Promise<ImprovedPrompt> {
  const data = await client.copilot<unknown>('/improve-prompt', input, signal);
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  if (typeof record.prompt !== 'string' || record.prompt.trim() === '') {
    throw new UnexpectedResponseError('the improved prompt');
  }
  return {
    prompt: record.prompt,
    model: typeof record.model === 'string' ? record.model : undefined,
    aiCredits: typeof record.aiCredits === 'number' && Number.isFinite(record.aiCredits) ? record.aiCredits : undefined,
  };
}
