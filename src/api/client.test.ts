import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKGROUND_CONNECTIONS, GitHubClient, isAbortError } from './client';

describe('GitHubClient background reads', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps background reads to a few connections, so other requests go out at once', async () => {
    const answers: (() => void)[] = [];
    const sent: string[] = [];
    let scansInFlight = 0;
    let mostScans = 0;
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      const scan = url.endsWith('/branches');
      if (scan) mostScans = Math.max(mostScans, ++scansInFlight);
      return new Promise<Response>((resolve) =>
        answers.push(() => {
          if (scan) scansInFlight -= 1;
          resolve(new Response('{}'));
        }),
      );
    });
    const client = new GitHubClient('token_value');

    const scans = Array.from({ length: BACKGROUND_CONNECTIONS + 2 }, (_, index) =>
      client.request('GET', `/repos/octo-org/repo-${index}/branches`, { background: true }),
    );
    await vi.waitFor(() => expect(sent).toHaveLength(BACKGROUND_CONNECTIONS));
    const user = client.request('GET', '/user');
    await vi.waitFor(() => expect(sent).toContain('/api/github/user'));
    while (answers.length > 0) {
      answers.shift()?.();
      await vi.waitFor(() => expect(answers.length > 0 || sent.length === BACKGROUND_CONNECTIONS + 3).toBe(true));
    }
    await Promise.all([...scans, user]);

    expect(mostScans).toBe(BACKGROUND_CONNECTIONS);
    expect(sent).toHaveLength(BACKGROUND_CONNECTIONS + 3);
  });

  it('stops waiting for a connection when its read is cancelled, without taking one', async () => {
    const answers: (() => void)[] = [];
    const sent: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      return new Promise<Response>((resolve) => answers.push(() => resolve(new Response('{}'))));
    });
    const client = new GitHubClient('token_value');
    const scans = Array.from({ length: BACKGROUND_CONNECTIONS }, (_, index) =>
      client.request('GET', `/repos/octo-org/repo-${index}/branches`, { background: true }),
    );
    await vi.waitFor(() => expect(sent).toHaveLength(BACKGROUND_CONNECTIONS));
    const controller = new AbortController();
    const cancelled = client.request('GET', '/repos/octo-org/late/branches', { background: true, signal: controller.signal });
    const next = client.request('GET', '/repos/octo-org/next/branches', { background: true });

    controller.abort();
    const outcome = await cancelled.then(
      () => 'sent',
      (error: unknown) => (isAbortError(error) ? 'cancelled' : 'failed'),
    );
    answers.shift()?.();
    await vi.waitFor(() => expect(sent.at(-1)).toBe('/api/github/repos/octo-org/next/branches'));
    for (const answer of answers.splice(0)) answer();
    await Promise.all([...scans, next]);

    expect(outcome).toBe('cancelled');
    expect(sent).not.toContain('/api/github/repos/octo-org/late/branches');
  });
});
