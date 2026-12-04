import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { renderServiceWorker } from './serviceWorker';

type Handler = (event: unknown) => void;

function loadWorker(precached: string[] = []) {
  const handlers: Record<string, Handler> = {};
  const cache = {
    addAll: async (urls: string[]) => {
      precached.push(...urls);
    },
    put: async () => undefined,
  };
  runInNewContext(renderServiceWorker('test', ['./', './index.html', './assets/app.js']), {
    self: {
      addEventListener: (type: string, handler: Handler) => {
        handlers[type] = handler;
      },
      location: new URL('http://127.0.0.1:4173/sw.js'),
      registration: { scope: 'http://127.0.0.1:4173/' },
    },
    caches: { open: async () => cache, match: async () => undefined, keys: async () => [], delete: async () => true },
    fetch: async () => new Response('network'),
    URL,
    Response,
    Promise,
  });
  return handlers;
}

function fetchEvent(url: string, init: { method?: string; mode?: string; headers?: Record<string, string> } = {}) {
  const event = {
    request: { url, method: init.method ?? 'GET', mode: init.mode ?? 'cors', headers: new Headers(init.headers) },
    responded: false,
    respondWith() {
      event.responded = true;
    },
    waitUntil() {},
  };
  return event;
}

describe('generated service worker', () => {
  it('precaches the app shell on install', async () => {
    const precached: string[] = [];
    const handlers = loadWorker(precached);
    let installing: Promise<unknown> = Promise.resolve();
    handlers.install?.({ waitUntil: (promise: Promise<unknown>) => (installing = promise) });
    await installing;
    expect(precached).toEqual(['./', './index.html', './assets/app.js']);
  });

  it('never intercepts GitHub API calls, writes, or requests carrying a token', () => {
    const handlers = loadWorker();
    const untouched = [
      fetchEvent('http://127.0.0.1:4173/api/github/agents/automations'),
      fetchEvent('http://127.0.0.1:4173/assets/app.js', { method: 'POST' }),
      fetchEvent('http://127.0.0.1:4173/assets/app.js', { headers: { authorization: 'Bearer token' } }),
      fetchEvent('https://avatars.githubusercontent.com/u/1'),
    ];
    for (const event of untouched) handlers.fetch?.(event);
    expect(untouched.map((event) => event.responded)).toEqual([false, false, false, false]);
  });

  it('answers navigations and app files so the app opens offline', () => {
    const handlers = loadWorker();
    const navigation = fetchEvent('http://127.0.0.1:4173/?action=create', { mode: 'navigate' });
    const asset = fetchEvent('http://127.0.0.1:4173/assets/app.js');
    handlers.fetch?.(navigation);
    handlers.fetch?.(asset);
    expect([navigation.responded, asset.responded]).toEqual([true, true]);
  });
});
