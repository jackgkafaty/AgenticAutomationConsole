import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitHubProxy, guardRequest, resolveTarget } from './githubProxy';

describe('resolveTarget', () => {
  it('allows only the documented routes and methods', () => {
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/repos?per_page=100&page=2&type=all')).toEqual({
      ok: true,
      method: 'GET',
      path: '/orgs/octo-org/repos',
      search: '?per_page=100&page=2&type=all',
    });
    expect(resolveTarget('POST', '/api/github/agents/repos/octo-org/.github/automations')).toMatchObject({ ok: true });
    expect(resolveTarget('POST', '/api/github/user')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('DELETE', '/api/github/agents/repos/octo-org/app/automations/abc_123')).toMatchObject({ ok: true });
    expect(resolveTarget('POST', '/api/github/agents/repos/octo-org/app/automations/abc_123/tasks')).toMatchObject({ ok: true });
    expect(resolveTarget('GET', '/api/github/agents/repos/octo-org/app/automations/abc_123/tasks?per_page=10')).toMatchObject({
      ok: true,
    });
    expect(resolveTarget('DELETE', '/api/github/agents/repos/octo-org/app/automations/abc_123/tasks')).toMatchObject({
      ok: false,
      status: 405,
    });
    const task = '/api/github/agents/repos/octo-org/app/tasks/ec96a814-c913-44de-8dbe-6af567f6f6ce';
    expect(resolveTarget('GET', task)).toMatchObject({ ok: true });
    expect(resolveTarget('PATCH', task)).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('GET', '/api/github/agents/repos/octo-org/app/tasks/latest')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('GET', '/api/github/user/orgs?per_page=100&page=2')).toMatchObject({ ok: true });
    expect(resolveTarget('GET', '/api/github/user/repos')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('DELETE', '/api/github/repos/octo-org/app')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('PUT', '/api/github/agents/repos/octo-org/app/automations')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('GET', '/api/github/repos/octo-org/app/branches?protected=true&per_page=1')).toMatchObject({ ok: true });
    expect(resolveTarget('GET', '/api/github/repos/octo-org/app/rulesets?includes_parents=true&targets=branch&per_page=100')).toMatchObject({
      ok: true,
    });
    expect(resolveTarget('GET', '/api/github/repos/octo-org/app/rules/branches/main')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('POST', '/api/github/repos/octo-org/app/rulesets')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('PUT', '/api/github/repos/octo-org/app/rulesets/42')).toMatchObject({ ok: true, method: 'PUT' });
    expect(resolveTarget('PUT', '/api/github/orgs/octo-org/rulesets/42')).toMatchObject({ ok: true, method: 'PUT' });
    expect(resolveTarget('PUT', '/api/github/enterprises/octo-enterprise/rulesets/42')).toMatchObject({ ok: true, method: 'PUT' });
    expect(resolveTarget('DELETE', '/api/github/enterprises/octo-enterprise/rulesets/42')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('DELETE', '/api/github/repos/octo-org/app/rulesets/42')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('PUT', '/api/github/repos/octo-org/app/rulesets/main')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('GET', '/api/github/repos/octo-org/app/rulesets/42/history?per_page=30')).toMatchObject({ ok: true });
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/rulesets/42/history/7')).toMatchObject({ ok: true });
    expect(resolveTarget('GET', '/api/github/enterprises/octo-enterprise/rulesets/42/history/7')).toMatchObject({ ok: true });
    expect(resolveTarget('PUT', '/api/github/repos/octo-org/app/rulesets/42/history/7')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('GET', '/api/github/agents/repos/octo-org/app/automations/abc_123/revisions?per_page=30')).toMatchObject({
      ok: true,
    });
    expect(resolveTarget('GET', '/api/github/agents/repos/octo-org/app/automations/abc_123/revisions?cursor=x')).toMatchObject({
      ok: false,
    });
    expect(resolveTarget('PATCH', '/api/github/agents/repos/octo-org/app/automations/available-tools')).toMatchObject({
      ok: false,
    });
  });

  it('allows custom property definitions and values, with names encoded exactly once', () => {
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/properties/schema')).toMatchObject({ ok: true });
    expect(resolveTarget('PATCH', '/api/github/orgs/octo-org/properties/schema')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('PUT', '/api/github/orgs/octo-org/properties/schema/Agentic-Repository')).toMatchObject({ ok: true });
    expect(resolveTarget('DELETE', '/api/github/orgs/octo-org/properties/schema/cost%24center%23id')).toMatchObject({
      ok: true,
      path: '/orgs/octo-org/properties/schema/cost%24center%23id',
    });
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/properties/schema/Agentic-Repository')).toMatchObject({ ok: false, status: 405 });
    expect(resolveTarget('PUT', '/api/github/orgs/octo-org/properties/schema/cost$center')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('PUT', '/api/github/orgs/octo-org/properties/schema/has%20space')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('PUT', '/api/github/orgs/octo-org/properties/schema/a%252Fb')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('PUT', `/api/github/orgs/octo-org/properties/schema/${'a'.repeat(76)}`)).toMatchObject({ ok: false });
    expect(resolveTarget('PATCH', '/api/github/orgs/octo-org/properties/values')).toMatchObject({ ok: true });
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/properties/values?per_page=100&page=3')).toMatchObject({ ok: true });
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/properties/values?repository_query=x')).toMatchObject({ ok: false, status: 400 });
    expect(resolveTarget('PATCH', '/api/github/repos/octo-org/app/properties/values')).toMatchObject({ ok: false, status: 404 });
  });

  it('rejects traversal, encoded segments, and unexpected query parameters', () => {
    expect(resolveTarget('GET', '/api/github/agents/repos/octo-org/../../user/automations')).toMatchObject({ ok: false });
    expect(resolveTarget('GET', '/api/github/../user')).toMatchObject({ ok: false, status: 404 });
    expect(resolveTarget('GET', '/api/github/orgs/octo%2Forg/repos')).toMatchObject({ ok: false });
    expect(resolveTarget('GET', '/api/github/orgs/octo-org/repos?q=secret')).toMatchObject({ ok: false, status: 400 });
    expect(resolveTarget('POST', '/api/github/agents/repos/o/r/automations?page=2')).toMatchObject({ ok: false, status: 400 });
    expect(resolveTarget('POST', '/api/github/graphql')).toMatchObject({ ok: false });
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
});

describe('createGitHubProxy', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  async function start(fetchImpl: (url: string, init: RequestInit) => Promise<Response>) {
    server = createServer(createGitHubProxy(fetchImpl));
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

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

  it('passes a well-formed entity tag on reads only, and relays 304 with its ETag', async () => {
    const sent: (string | null)[] = [];
    const origin = await start(async (_url, init) => {
      sent.push(new Headers(init.headers).get('if-none-match'));
      return new Response(null, { status: 304, headers: { etag: 'W/"abc123"' } });
    });
    const headers = { 'x-automation-console': '1', authorization: 'Bearer token_value' };

    const read = await fetch(`${origin}/api/github/repos/o/r/branches?protected=true&per_page=1`, {
      headers: { ...headers, 'if-none-match': 'W/"abc123"' },
    });
    await fetch(`${origin}/api/github/repos/o/r/branches?protected=true&per_page=1`, {
      headers: { ...headers, 'if-none-match': 'W/"abc", "def"' },
    });
    await fetch(`${origin}/api/github/repos/o/r/rulesets/42`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json', 'if-none-match': 'W/"abc123"' },
      body: '{}',
    });

    expect(read.status).toBe(304);
    expect(read.headers.get('etag')).toBe('W/"abc123"');
    expect(sent).toEqual(['W/"abc123"', null, null]);
  });
});
