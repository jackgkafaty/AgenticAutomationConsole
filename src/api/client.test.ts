import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKGROUND_CONNECTIONS, CompanionUnavailableError, GitHubApiError, GitHubClient, isAbortError } from './client';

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

describe('GitHubClient token renewal', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renews an expiring token once, shortly before it expires, and sends the new one from then on', async () => {
    const sent: (string | null)[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(new Headers(init.headers).get('authorization'));
      return new Response('{}');
    });
    const renewals: string[] = [];
    const client = new GitHubClient('token_value');
    client.renewWith({
      refreshToken: 'refresh_value',
      expiresAt: Date.now() + 60_000,
      renew: async (refreshToken) => {
        renewals.push(refreshToken);
        return { token: 'renewed_token', refreshToken: 'renewed_refresh', expiresIn: 28_800 };
      },
    });

    await Promise.all([client.request('GET', '/user'), client.request('GET', '/user/orgs')]);
    await client.request('GET', '/user');

    expect(renewals).toEqual(['refresh_value']);
    expect(sent).toEqual(['Bearer renewed_token', 'Bearer renewed_token', 'Bearer renewed_token']);
  });

  it('stops renewing once GitHub refuses the refresh token, and waits after a failure that can pass', async () => {
    const sent: (string | null)[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(new Headers(init.headers).get('authorization'));
      return new Response('{}');
    });
    const tries = { refused: 0, dropped: 0 };
    const refused = new GitHubClient('token_value');
    refused.renewWith({
      refreshToken: 'refresh_value',
      expiresAt: Date.now() + 60_000,
      renew: async () => {
        tries.refused += 1;
        throw new GitHubApiError(401, new Headers(), { message: 'Your GitHub login expired. Log in again.', source: 'local-companion' });
      },
    });
    const dropped = new GitHubClient('other_token');
    dropped.renewWith({
      refreshToken: 'refresh_value',
      expiresAt: Date.now() + 60_000,
      renew: async () => {
        tries.dropped += 1;
        throw new CompanionUnavailableError();
      },
    });

    for (const client of [refused, refused, dropped, dropped]) await client.request('GET', '/user');

    expect(tries).toEqual({ refused: 1, dropped: 1 });
    expect(sent).toEqual(['Bearer token_value', 'Bearer token_value', 'Bearer other_token', 'Bearer other_token']);
  });
});
