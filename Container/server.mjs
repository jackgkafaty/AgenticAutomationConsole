// The production server, used by the container and by `npm run prod`. It serves the app's build from dist/ and mounts
// the app's own GitHub proxy, GitHub sign-in, Copilot prompt improvement, run log reader, list of your automations, and
// security policy (server/githubProxy.ts, server/githubSignIn.ts, server/copilotPrompt.ts, server/agentSessions.ts,
// server/userAutomations.ts, and server/contentSecurityPolicy.ts, loaded as TypeScript by Node), so it behaves like
// `vite preview` without Vite. The only npm package it uses at run time is the Copilot SDK, loaded
// when a prompt is improved. It sits in Container/ next to server/ and dist/ in the repository and in the image alike.
//
//   node Container/server.mjs [--host 127.0.0.1] [--port 4173]
//
// It listens on 127.0.0.1 unless told otherwise, like the app's other servers. The container passes --host 0.0.0.0.
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { parseArgs } from 'node:util';

if (!process.features.typescript) {
  console.error('This server loads the app’s TypeScript server modules, which needs Node.js 22.18 or later.');
  process.exit(1);
}
const { buildContentSecurityPolicy } = await import('../server/contentSecurityPolicy.ts');
const { API_PREFIX, createGitHubProxy } = await import('../server/githubProxy.ts');
const { COPILOT_PREFIX, createPromptImprover } = await import('../server/copilotPrompt.ts');
const { AGENT_SESSIONS_PREFIX, createAgentSessions } = await import('../server/agentSessions.ts');
const { SIGN_IN_PREFIX, createGitHubSignIn } = await import('../server/githubSignIn.ts');
const { USER_AUTOMATIONS_PREFIX, createUserAutomations } = await import('../server/userAutomations.ts');

const { values: options } = parseArgs({
  options: { host: { type: 'string', default: '127.0.0.1' }, port: { type: 'string', default: '4173' } },
});
const HOST = options.host;
const PORT = Number(options.port);
const ROOT = resolve(import.meta.dirname, '..', 'dist');
const INDEX = join(ROOT, 'index.html');

// The same policy `vite preview` sends for the build, on every response, the proxy's included.
const SECURITY_HEADERS = {
  'Content-Security-Policy': `${buildContentSecurityPolicy(await readFile(INDEX, 'utf8'))}; frame-ancestors 'none'`,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

const proxy = createGitHubProxy();
const improvePrompt = createPromptImprover();
const readRunLog = createAgentSessions();
const signIn = createGitHubSignIn();
const listUserAutomations = createUserAutomations();

// Like Vite's host check: only localhost names and IP addresses, so a rebinding DNS name can't reach the app.
function allowedHost(host) {
  if (!host) return false;
  const name = host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.replace(/:\d+$/, '');
  return name === 'localhost' || name.endsWith('.localhost') || isIP(name) !== 0;
}

function send(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(message);
}

/** The path a request names, or null when its URL can't be read, such as `//[`. */
function requestPath(url) {
  try {
    return new URL(url, 'http://localhost').pathname;
  } catch {
    return null;
  }
}

/** The file a request path names inside dist/, or null if it would leave it or names a dotfile. */
function fileFor(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const file = resolve(ROOT, `.${decoded.endsWith('/') ? `${decoded}index.html` : decoded}`);
  if (file !== ROOT && !file.startsWith(ROOT + sep)) return null;
  return file.slice(ROOT.length).split(sep).some((part) => part.startsWith('.')) ? null : file;
}

async function serveFile(request, response, file) {
  const info = await stat(file);
  const modified = info.mtime.toUTCString();
  // Hashed build assets never change; everything else (the page, manifest, icons) is checked each time.
  const immutable = file.startsWith(join(ROOT, 'assets') + sep);
  const headers = {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Last-Modified': modified,
  };
  if (!immutable && request.headers['if-modified-since'] === modified) {
    response.writeHead(304, headers);
    response.end();
    return;
  }
  response.writeHead(200, { ...headers, 'Content-Length': info.size });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  // A file that goes away mid-response, as during a rebuild, or a client that leaves ends only this response.
  pipeline(createReadStream(file), response, (error) => {
    if (error) response.destroy();
  });
}

async function handle(request, response) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
  if (!allowedHost(request.headers.host)) {
    send(response, 403, 'Blocked request. This host is not allowed. Open the app at http://127.0.0.1 or http://localhost.');
    return;
  }

  const url = request.url ?? '/';
  if (url === API_PREFIX || url.startsWith(`${API_PREFIX}/`) || url.startsWith(`${API_PREFIX}?`)) {
    await proxy(request, response);
    return;
  }
  if (url === COPILOT_PREFIX || url.startsWith(`${COPILOT_PREFIX}/`) || url.startsWith(`${COPILOT_PREFIX}?`)) {
    await improvePrompt(request, response);
    return;
  }
  if (url === SIGN_IN_PREFIX || url.startsWith(`${SIGN_IN_PREFIX}/`) || url.startsWith(`${SIGN_IN_PREFIX}?`)) {
    await signIn(request, response);
    return;
  }
  if (url === AGENT_SESSIONS_PREFIX || url.startsWith(`${AGENT_SESSIONS_PREFIX}/`)) {
    await readRunLog(request, response);
    return;
  }
  if (url === USER_AUTOMATIONS_PREFIX || url.startsWith(`${USER_AUTOMATIONS_PREFIX}?`) || url.startsWith(`${USER_AUTOMATIONS_PREFIX}/`)) {
    await listUserAutomations(request, response);
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    send(response, 405, 'Method not allowed.');
    return;
  }

  const pathname = requestPath(url);
  if (pathname === null) {
    send(response, 400, 'Bad request: the URL can’t be read.');
    return;
  }
  const file = fileFor(pathname);
  try {
    if (file && (await stat(file)).isFile()) {
      await serveFile(request, response, file);
      return;
    }
  } catch {
    // Not a file: fall through.
  }
  // Like Vite's single-page fallback: a page request for anything else gets the app.
  if (request.headers.accept?.includes('text/html')) {
    await serveFile(request, response, INDEX);
    return;
  }
  send(response, 404, 'Not found.');
}

// Every request settles here: one that fails gets a 500, or is cut off if it had started answering, and the server
// keeps running for everyone else. Nothing from the request is logged.
const server = createServer((request, response) => {
  handle(request, response).catch((error) => {
    console.error(`A request failed (${error?.code ?? error?.name ?? 'unknown error'}).`);
    try {
      if (response.headersSent) response.destroy();
      else send(response, 500, 'The local server couldn’t answer this request.');
    } catch {
      response.destroy();
    }
  });
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Stop what's using it, or pass --port.` : error.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const published = HOST === '127.0.0.1' ? '' : ' (or the port you published)';
  console.log(`Agentic Automation Console is running. Open http://127.0.0.1:${PORT}${published}.`);
});

// Node runs as PID 1 in a container, which ignores Ctrl+C and `docker stop` unless they're handled.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
