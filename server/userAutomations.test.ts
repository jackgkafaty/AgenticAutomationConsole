import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createUserAutomations, PAGE_SIZE, parseListRequest, readAllPages } from './userAutomations';

const automations = (page: number, count: number) => Array.from({ length: count }, (_, index) => ({ id: `${page}-${index}`, name: 'Triage' }));
const pageOf = (url: string) => Number(new URL(url).searchParams.get('page'));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('parseListRequest', () => {
  it('takes only an optional type of personal or shared', () => {
    expect(parseListRequest('/api/user-automations')).toEqual({ ok: true, type: null });
    expect(parseListRequest('/api/user-automations?type=shared')).toEqual({ ok: true, type: 'shared' });
    expect(parseListRequest('/api/user-automations?type=admin')).toMatchObject({ ok: false, status: 400 });
    expect(parseListRequest('/api/user-automations?page=2')).toMatchObject({ ok: false, status: 400 });
    expect(parseListRequest('/api/user-automations?type=shared&type=personal')).toMatchObject({ ok: false, status: 400 });
    expect(parseListRequest('/api/user-automations/../github/user')).toMatchObject({ ok: false, status: 404 });
  });
});

describe('readAllPages', () => {
  it('reads pages several at a time once page 1 is full, until one comes back short', async () => {
    let inFlight = 0;
    let most = 0;
    const urls: string[] = [];
    const pages: number[] = [];
    const result = await readAllPages({
      fetchImpl: async (url) => {
        urls.push(url);
        inFlight += 1;
        most = Math.max(most, inFlight);
        await wait(5);
        inFlight -= 1;
        const page = pageOf(url);
        return Response.json(automations(page, page < 7 ? PAGE_SIZE : page === 7 ? 30 : 0));
      },
      authorization: 'Bearer token_value',
      type: 'shared',
      signal: new AbortController().signal,
      onPage: (page) => pages.push(page),
      parallel: 4,
      speculateAfterMs: 60_000,
    });

    expect(result).toEqual({ pages: 7 });
    expect(pages.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(most).toBe(4);
    expect(new Set(urls.map((url) => new URL(url).origin + new URL(url).pathname))).toEqual(new Set(['https://api.github.com/agents/automations']));
    expect(new URL(urls[0] ?? '').searchParams.toString()).toBe('per_page=100&page=1&type=shared');
  });

  it('asks for more pages alongside a slow page 1', async () => {
    const started: number[] = [];
    let firstDone = false;
    await readAllPages({
      fetchImpl: async (url) => {
        const page = pageOf(url);
        started.push(page);
        if (page === 1) {
          await wait(40);
          firstDone = true;
          return Response.json(automations(1, PAGE_SIZE));
        }
        return Response.json(automations(page, page === 2 ? 3 : 0));
      },
      authorization: 'Bearer token_value',
      type: null,
      signal: new AbortController().signal,
      onPage: () => undefined,
      parallel: 3,
      speculateAfterMs: 5,
    });

    expect(started.slice(0, 3)).toEqual([1, 2, 3]);
    expect(firstDone).toBe(true);
  });

  it('stops at a page GitHub refuses, passing on its status and rate limit headers', async () => {
    const pages: number[] = [];
    const result = await readAllPages({
      fetchImpl: async (url) =>
        pageOf(url) === 1
          ? Response.json(automations(1, PAGE_SIZE))
          : Response.json({ message: 'You have exceeded a secondary rate limit.' }, { status: 403, headers: { 'retry-after': '60' } }),
      authorization: 'Bearer token_value',
      type: null,
      signal: new AbortController().signal,
      onPage: (page) => pages.push(page),
      parallel: 2,
    });

    expect(pages).toEqual([1]);
    expect(result).toEqual({
      failure: { status: 403, headers: { 'retry-after': '60' }, body: { message: 'You have exceeded a secondary rate limit.' } },
    });
  });
});

describe('readAllPages past the end', () => {
  // A page asked for ahead of knowing where the list ends can fail without the list failing.
  const list = (failing: number) =>
    readAllPages({
      fetchImpl: async (url) => {
        const page = pageOf(url);
        if (page === failing) return Response.json({ message: 'Not Found' }, { status: 404 });
        if (page === 3) await wait(20);
        return Response.json(automations(page, page < 3 ? PAGE_SIZE : page === 3 ? 30 : 0));
      },
      authorization: 'Bearer token_value',
      type: null,
      signal: new AbortController().signal,
      onPage: () => {},
      parallel: 4,
      speculateAfterMs: 60_000,
    });

  it('completes when only a page past the end fails', async () => {
    await expect(list(4)).resolves.toEqual({ pages: 3 });
  });

  it('fails when a page within the list fails', async () => {
    await expect(list(2)).resolves.toMatchObject({ failure: { status: 404 } });
  });
});

describe('createUserAutomations', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  async function start(fetchImpl: (url: string, init: RequestInit) => Promise<Response>) {
    server = createServer(createUserAutomations(fetchImpl));
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/user-automations`;
  }

  it('refuses other pages, other methods, and requests without a token before asking GitHub', async () => {
    let called = false;
    const url = await start(async () => {
      called = true;
      return Response.json([]);
    });
    const app = { 'x-automation-console': '1' };

    const otherPage = await fetch(url, { headers: { authorization: 'Bearer token_value' } });
    const write = await fetch(url, { method: 'POST', headers: { ...app, authorization: 'Bearer token_value' }, body: '{}' });
    const missingToken = await fetch(url, { headers: app });

    expect([otherPage.status, write.status, missingToken.status]).toEqual([403, 405, 401]);
    expect(called).toBe(false);
  });

  it('streams each page as a line, then says it’s done', async () => {
    const url = await start(async (target) => Response.json(automations(pageOf(target), pageOf(target) === 1 ? 2 : 0)));

    const response = await fetch(url, { headers: { 'x-automation-console': '1', authorization: 'Bearer token_value' } });
    const lines = (await response.text()).trim().split('\n').map((line) => JSON.parse(line) as unknown);

    expect(response.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8');
    expect(lines).toEqual([{ page: 1, automations: automations(1, 2) }, { done: true, pages: 1 }]);
  });
});
