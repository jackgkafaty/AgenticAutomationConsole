import type { GitHubClient } from './client';

/** When an event happened. Some events carry the zero time (year 1) instead of a real one; those have none. */
function eventTime(value: unknown): string {
  if (typeof value !== 'string') return '';
  const ms = Date.parse(value);
  return Number.isNaN(ms) || ms <= 0 ? '' : value;
}

/** One event of an agent session, as the Copilot API records it. Its data is untrusted agent output. */
export interface SessionEvent {
  id: string;
  type: string;
  /** Empty when GitHub didn't record a real time. */
  timestamp: string;
  data: Record<string, unknown>;
}

/**
 * A page of a session's events, oldest first, after the given event or from the start. `more` says further events are
 * already waiting to be read.
 */
export async function getSessionEvents(
  client: GitHubClient,
  sessionId: string,
  after: string | undefined,
  signal?: AbortSignal,
): Promise<{ events: SessionEvent[]; total?: number; more: boolean }> {
  const query = after ? `?after=${encodeURIComponent(after)}` : '';
  const data = await client.agentSessions<unknown>(`/${encodeURIComponent(sessionId)}/events${query}`, signal);
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const events = (Array.isArray(record.events) ? record.events : []).flatMap((value: unknown) => {
    if (typeof value !== 'object' || value === null) return [];
    const event = value as Record<string, unknown>;
    if (typeof event.id !== 'string' || typeof event.type !== 'string') return [];
    const payload = event.data;
    return [
      {
        id: event.id,
        type: event.type,
        timestamp: eventTime(event.timestamp),
        data: typeof payload === 'object' && payload !== null && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {},
      },
    ];
  });
  return { events, total: typeof record.total === 'number' ? record.total : undefined, more: record.more === true };
}
