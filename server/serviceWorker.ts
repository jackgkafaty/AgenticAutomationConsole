import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

export const SERVICE_WORKER_FILE = 'sw.js';
const CACHE_PREFIX = 'aac-shell-';

function listFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && !entry.name.startsWith('.')) files.push(path);
    }
  };
  try {
    walk(dir);
  } catch {
    return [];
  }
  return files;
}

/**
 * Service worker source. It precaches the app shell for offline launches and never intercepts API requests, so
 * tokens and live GitHub data are never cached.
 */
export function renderServiceWorker(version: string, precache: readonly string[]): string {
  return `// Generated at build time by server/serviceWorker.ts.
const CACHE = ${JSON.stringify(`${CACHE_PREFIX}${version}`)};
const PRECACHE = ${JSON.stringify(precache)};
const SHELL = new URL('./index.html', self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith(${JSON.stringify(CACHE_PREFIX)}) && key !== CACHE).map((key) => caches.delete(key)),
        ),
      ),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  // GitHub API calls carry the token and live data, so they always go straight to the network.
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.includes('/api/') ||
    request.headers.has('authorization')
  ) {
    return;
  }
  if (request.mode === 'navigate') {
    // Network first keeps a running server's newest build; the cached shell covers offline launches.
    event.respondWith(fetch(request).catch(() => caches.match(SHELL).then((cached) => cached || Response.error())));
    return;
  }
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
          }
          return response;
        }),
    ),
  );
});
`;
}

/** Emits sw.js with a precache list and a version derived from the build's file names and contents. */
export function serviceWorker(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'automation-console:service-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      config = resolved;
    },
    generateBundle(_options, bundle) {
      const hash = createHash('sha256');
      const files = new Set<string>();
      for (const [fileName, output] of Object.entries(bundle)) {
        if (fileName === SERVICE_WORKER_FILE || fileName.endsWith('.map')) continue;
        files.add(fileName);
        hash.update(fileName).update(output.type === 'chunk' ? output.code : output.source);
      }
      for (const path of config.publicDir ? listFiles(config.publicDir) : []) {
        const fileName = relative(config.publicDir, path).split(sep).join('/');
        if (files.has(fileName)) continue;
        files.add(fileName);
        hash.update(fileName).update(readFileSync(path));
      }
      const precache = ['./', ...[...files].sort().map((file) => `./${file}`)];
      this.emitFile({
        type: 'asset',
        fileName: SERVICE_WORKER_FILE,
        source: renderServiceWorker(hash.digest('hex').slice(0, 16), precache),
      });
    },
  };
}
