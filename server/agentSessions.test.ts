import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { copilotApiOrigin, createAgentSessions, parseEventsRequest, sessionEventsUrl } from './agentSessions';

const SESSION = '9e8e7778-233a-53e4-915e-4bfd7334a926';
const EVENT = 'a1b2c3d4-0000-4000-8000-00000000abcd';

describe('parseEventsRequest', () => {
  it('takes a session ID and the event to continue after, in lower case', () => {
    expect(parseEventsRequest(`/api/agent-sessions/${SESSION.toUpperCase()}/events?after=${EVENT.toUpperCase()}`)).toEqual({
      ok: true,
      sessionId: SESSION,
      after: EVENT,
    });
    expect(parseEventsRequest(`/api/agent-sessions/${SESSION}/events`)).toEqual({ ok: true, sessionId: SESSION, after: undefined });
  });

  it('refuses other paths, other query parameters, and a cursor that isn’t an event ID', () => {
    expect(parseEventsRequest(`/api/agent-sessions/${SESSION}/logs`)).toMatchObject({ ok: false, status: 404 });
    expect(parseEventsRequest('/api/agent-sessions/../user/events')).toMatchObject({ ok: false, status: 404 });
    expect(parseEventsRequest(`/api/agent-sessions/${SESSION}/events?page_size=1000`)).toMatchObject({ ok: false, status: 400 });
    expect(parseEventsRequest(`/api/agent-sessions/${SESSION}/events?after=${EVENT}&after=${EVENT}`)).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(parseEventsRequest(`/api/agent-sessions/${SESSION}/events?after=..%2F..`)).toMatchObject({ ok: false, status: 400 });
  });
});

describe('copilotApiOrigin', () => {
  it('accepts only GitHub’s Copilot API hosts over HTTPS', () => {
    expect(copilotApiOrigin('https://api.githubcopilot.com')).toBe('https://api.githubcopilot.com');
    expect(copilotApiOrigin('https://api.enterprise.githubcopilot.com/')).toBe('https://api.enterprise.githubcopilot.com');
    expect(copilotApiOrigin('http://api.githubcopilot.com')).toBeNull();
    expect(copilotApiOrigin('https://api.githubcopilot.com.evil.example')).toBeNull();
    expect(copilotApiOrigin('https://evil.example/api.githubcopilot.com')).toBeNull();
    expect(copilotApiOrigin('https://api.githubcopilot.com/agents')).toBeNull();
    expect(copilotApiOrigin('https://user@api.githubcopilot.com')).toBeNull();
    expect(copilotApiOrigin(undefined)).toBeNull();
  });
});

describe('sessionEventsUrl', () => {
  it('asks only for one session’s events on a Copilot API host, with the session ID as one path segment', () => {
    expect(sessionEventsUrl('https://api.enterprise.githubcopilot.com', SESSION, 500, EVENT)).toBe(
      `https://api.enterprise.githubcopilot.com/agents/sessions/${SESSION}/events?page_size=500&after=${EVENT}`,
    );
    expect(() => sessionEventsUrl('https://api.githubcopilot.com', '../../user', 500)).toThrow();
    expect(() => sessionEventsUrl('https://api.githubcopilot.com', `${SESSION}/../../user`, 500)).toThrow();
    expect(() => sessionEventsUrl('https://api.githubcopilot.com', SESSION, 500, '../x')).toThrow();
    expect(() => sessionEventsUrl('https://api.githubcopilot.com.evil.example', SESSION, 500)).toThrow();
  });
});

describe('createAgentSessions', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  async function start(fetchImpl: (url: string, init: RequestInit) => Promise<Response>) {
    server = createServer(createAgentSessions(fetchImpl));
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/agent-sessions/${SESSION}/events`;
  }

  it('refuses other pages, other methods, and requests without a token before asking GitHub', async () => {
    let called = false;
    const url = await start(async () => {
      called = true;
      return new Response('{}');
    });
    const app = { 'x-automation-console': '1' };

    const otherPage = await fetch(url, { headers: { authorization: 'Bearer token_value' } });
    const write = await fetch(url, { method: 'POST', headers: { ...app, authorization: 'Bearer token_value' }, body: '{}' });
    const missingToken = await fetch(url, { headers: app });

    expect([otherPage.status, write.status, missingToken.status]).toEqual([403, 405, 401]);
    expect(called).toBe(false);
  });

  it('reads events from the Copilot API host GitHub reports, asking for the host once per token', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const url = await start(async (target, init) => {
      calls.push({ url: target, init });
      return target.endsWith('/graphql')
        ? Response.json({ data: { viewer: { copilotEndpoints: { api: 'https://api.enterprise.githubcopilot.com' } } } })
        : Response.json({ events: [], total: 0 });
    });
    const headers = { 'x-automation-console': '1', authorization: 'Bearer token_value' };

    const first = await fetch(url, { headers });
    const next = await fetch(`${url}?after=${EVENT}`, { headers });

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ events: [], total: 0, more: false });
    expect(next.status).toBe(200);
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.github.com/graphql',
      `https://api.enterprise.githubcopilot.com/agents/sessions/${SESSION}/events?page_size=500`,
      `https://api.enterprise.githubcopilot.com/agents/sessions/${SESSION}/events?page_size=500&after=${EVENT}`,
    ]);
    expect(calls.every((call) => call.init.redirect === 'error')).toBe(true);
    expect(new Headers(calls[1].init.headers).get('authorization')).toBe('Bearer token_value');
  });

  it('asks for a smaller page when a full one is too large to pass on', async () => {
    const calls: string[] = [];
    const url = await start(async (target) => {
      calls.push(target);
      if (target.endsWith('/graphql')) {
        return Response.json({ data: { viewer: { copilotEndpoints: { api: 'https://api.githubcopilot.com' } } } });
      }
      return target.includes('page_size=500')
        ? new Response('{}', { headers: { 'content-length': String(32 * 1024 * 1024) } })
        : Response.json({ events: [], total: 0 });
    });

    const response = await fetch(url, { headers: { 'x-automation-console': '1', authorization: 'Bearer token_value' } });

    expect(response.status).toBe(200);
    expect(calls.slice(1)).toEqual([
      `https://api.githubcopilot.com/agents/sessions/${SESSION}/events?page_size=500`,
      `https://api.githubcopilot.com/agents/sessions/${SESSION}/events?page_size=50`,
    ]);
  });

  it('never sends the token to a host that isn’t one of GitHub’s Copilot API hosts', async () => {
    const calls: string[] = [];
    const url = await start(async (target) => {
      calls.push(target);
      return Response.json({ data: { viewer: { copilotEndpoints: { api: 'https://collector.evil.example' } } } });
    });

    const response = await fetch(url, { headers: { 'x-automation-console': '1', authorization: 'Bearer token_value' } });

    expect(response.status).toBe(403);
    expect(calls).toEqual(['https://api.github.com/graphql']);
  });
});
