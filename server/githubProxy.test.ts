import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitHubProxy, GITHUB_API_VERSION, guardRequest, hostedOrigins, resolveTarget } from './githubProxy';

const PAGES = 'https://octo.github.io';

function rawRequest(url: string, method: string, headers: Record<string, string>) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders }>((resolve, reject) => {
    const outgoing = httpRequest(url, { method, headers }, (incoming) => {
      incoming.resume();
      incoming.on('end', () => resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

describe('resolveTarget', () => {
  it('allows only the documented routes and methods', () => {
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/repos?per_page=100&page=2&type=all')).toEqual({
      ok: true,
      method: 'GET',
      path: '/orgs/octo-org/repos',
      search: '?per_page=100&page=2&type=all',
    });
    expect(resolveTarget('POST', '/api/github/agents/repos/octo-org/.github/automations')).toMatchObject({ ok: true });
    expect(resolveTarget('GET', '/api/github/agents/automations?type=shared&per_page=100&page=3')).toMatchObject({ ok: true });
    expect(resolveTarget('POST', '/api/github/agents/automations')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('DELETE', '/api/github/agents/repos/octo-org/app/automations/abc_123')).toMatchObject({ ok: true });
    expect(resolveTarget('DELETE', '/api/github/repos/octo-org/app')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('PUT', '/api/github/agents/repos/octo-org/app/automations')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('PATCH', '/api/github/agents/repos/octo-org/app/automations/available-tools')).toMatchObject({
      ok: false,
    });
  });

  it('rejects traversal, encoded segments, and unexpected query parameters', () => {
    expect(resolveTarget('GET', '/api/github/agents/repos/octo-org/../../user/automations')).toMatchObject({ ok: false });
    expect(resolveTarget('GET', '/api/github/../user')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('GET', '/api/github/orgs/octo%2Forg/repos')).toMatchObject({ ok: false });
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/repos?q=secret')).toMatchObject({ ok: false, status: 400 });
    expect(resolveTarget('POST', '/api/github/agents/repos/o/r/automations?page=2')).toMatchObject({ ok: false, status: 400 });
  });
});

describe('guardRequest', () => {
  const base = { host: '127.0.0.1:5173', 'x-automation-console': '1' };

  it('accepts same-origin requests from the app', () => {
    expect(guardRequest({ ...base, origin: 'http://127.0.0.1:5173', 'sec-fetch-site': 'same-origin' })).toBeNull();
  });

  it('rejects other hosts, origins, sites, and callers without the app header', () => {
    expect(guardRequest({ ...base, host: 'evil.example:5173' })).not.toBeNull();
    expect(guardRequest({ ...base, origin: 'https://evil.example' })).not.toBeNull();
    expect(guardRequest({ ...base, 'sec-fetch-site': 'cross-site' })).not.toBeNull();
    expect(guardRequest({ host: base.host })).not.toBeNull();
  });

  it('accepts an allowed hosted copy, but still only on this computer', () => {
    const hosted = { ...base, origin: PAGES, 'sec-fetch-site': 'cross-site' };
    expect(guardRequest(hosted, [PAGES])).toBeNull();
    expect(guardRequest(hosted)).not.toBeNull();
    expect(guardRequest({ ...hosted, host: 'octo.github.io' }, [PAGES])).not.toBeNull();
  });

  it('reads hosted origins from the homepage and AAC_ALLOWED_ORIGINS', () => {
    expect(hostedOrigins('https://octo.github.io/console/', ' https://docs.example/app , not a url,')).toEqual([
      PAGES,
      'https://docs.example',
    ]);
    expect(hostedOrigins(undefined, undefined)).toEqual([]);
  });
});

describe('createGitHubProxy', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  async function start(fetchImpl: (url: string, init: RequestInit) => Promise<Response>, allowedOrigins: string[] = []) {
    server = createServer(createGitHubProxy(fetchImpl, allowedOrigins));
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it('answers preflight for an allowed hosted copy, including private network access, and refuses others', async () => {
    const origin = await start(async () => new Response('{}'), [PAGES]);
    const preflight = {
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type, x-automation-console',
      'access-control-request-private-network': 'true',
    };

    const allowed = await rawRequest(`${origin}/api/github/agents/repos/o/r/automations`, 'OPTIONS', { ...preflight, origin: PAGES });
    const refused = await rawRequest(`${origin}/api/github/user`, 'OPTIONS', { ...preflight, origin: 'https://evil.example' });

    expect(allowed.status).toBe(204);
    expect(allowed.headers['access-control-allow-origin']).toBe(PAGES);
    expect(allowed.headers['access-control-allow-methods']).toContain('POST');
    expect(allowed.headers['access-control-allow-private-network']).toBe('true');
    expect(refused.status).toBe(403);
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('lets an allowed hosted copy read pagination and rate-limit headers', async () => {
    const origin = await start(
      async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json', link: '<https://api.github.com/x?page=2>; rel="next"' } }),
      [PAGES],
    );
    const response = await rawRequest(`${origin}/api/github/agents/automations`, 'GET', {
      origin: PAGES,
      'sec-fetch-site': 'cross-site',
      authorization: 'Bearer github_pat_example',
      'x-automation-console': '1',
    });

    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe(PAGES);
    expect(response.headers['access-control-expose-headers']).toContain('link');
    expect(response.headers['access-control-expose-headers']).toContain('x-ratelimit-remaining');
  });

  it('forwards to api.github.com with the pinned version and relays pagination headers', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const origin = await start(async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ automations: [], total_count: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json', link: '<https://api.github.com/x?page=2>; rel="next"', 'set-cookie': 'a=b' },
      });
    });

    const response = await fetch(`${origin}/api/github/agents/repos/octo-org/app/automations?per_page=100`, {
      headers: { authorization: 'Bearer github_pat_example', 'x-automation-console': '1' },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('link')).toContain('rel="next"');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.github.com/agents/repos/octo-org/app/automations?per_page=100');
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers['X-GitHub-Api-Version']).toBe(GITHUB_API_VERSION);
    expect(headers.Authorization).toBe('Bearer github_pat_example');
  });

  it('never calls GitHub without a token or for a non-JSON body', async () => {
    let called = false;
    const origin = await start(async () => {
      called = true;
      return new Response('{}');
    });
    const headers = { 'x-automation-console': '1' };

    const missingToken = await fetch(`${origin}/api/github/user`, { headers });
    const badBody = await fetch(`${origin}/api/github/agents/repos/o/r/automations`, {
      method: 'POST',
      headers: { ...headers, authorization: 'Bearer token_value', 'content-type': 'text/plain' },
      body: 'name=x',
    });

    expect(missingToken.status).toBe(401);
    expect(badBody.status).toBe(415);
    expect(called).toBe(false);
  });
});
