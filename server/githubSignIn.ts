import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';
import { guardRequest, readJsonBody, sendJson } from './githubProxy.ts';

export const SIGN_IN_PREFIX = '/api/sign-in/github';
const GITHUB_ORIGIN = 'https://github.com';

/**
 * The client ID of the console's OAuth App on github.com, Agentic Automation Console. Login uses GitHub's device flow,
 * which needs only this public ID and no client secret, so it's safe to ship in the app and the image.
 * `AAC_GITHUB_CLIENT_ID` replaces it, for an organization that registers its own app.
 */
export const DEFAULT_CLIENT_ID = 'Ov23ctFX3mLL9hn6cXR7';

/**
 * What signing in asks for: what a classic token with the repo scope can do, the user's organizations to pick from, and
 * admin:org, which GitHub requires to manage custom properties.
 */
export const SIGN_IN_SCOPES = 'repo read:org admin:org';

const CLIENT_ID = /^[A-Za-z0-9._-]{8,64}$/;
const DEVICE_CODE = /^[A-Za-z0-9]{8,128}$/;
const USER_CODE = /^[A-Za-z0-9-]{4,16}$/;
const ACCESS_TOKEN = /^[A-Za-z0-9_]{20,255}$/;
const REFRESH_TOKEN = /^[A-Za-z0-9_]{20,512}$/;
const UPSTREAM_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const USER_AGENT = 'agentic-automation-console';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** The OAuth App client ID sign-in uses, or null when none is set or it doesn't look like one. */
export function signInClientId(env: Record<string, string | undefined> = process.env): string | null {
  const value = (env.AAC_GITHUB_CLIENT_ID || DEFAULT_CLIENT_ID).trim();
  return CLIENT_ID.test(value) ? value : null;
}

/** A token GitHub issued. An OAuth App with expiring tokens adds when it expires and the refresh token to renew it. */
export interface IssuedToken {
  status: 'authorized';
  token: string;
  scopes: string[];
  /** Seconds until the token expires. */
  expiresIn?: number;
  refreshToken?: string;
}

export type TokenPoll =
  | IssuedToken
  | { status: 'pending' }
  | { status: 'slow_down'; interval?: number }
  | { status: 'expired' }
  | { status: 'denied' };

class SignInError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** GitHub's answer to starting a sign-in, checked: the code to show, where to enter it, and how often to ask. */
export function readDeviceCode(data: unknown) {
  if (!isRecord(data)) throw new SignInError(502, 'GitHub sent an answer the console couldn’t read.');
  if (typeof data.error === 'string') throw signInFailure(data.error);
  const { device_code: deviceCode, user_code: userCode, verification_uri: verificationUri, expires_in: expiresIn } = data;
  const interval = typeof data.interval === 'number' && data.interval > 0 ? data.interval : 5;
  if (
    typeof deviceCode !== 'string' ||
    !DEVICE_CODE.test(deviceCode) ||
    typeof userCode !== 'string' ||
    !USER_CODE.test(userCode) ||
    typeof verificationUri !== 'string' ||
    typeof expiresIn !== 'number'
  ) {
    throw new SignInError(502, 'GitHub sent an answer the console couldn’t read.');
  }
  // The page opens this address, so it must be GitHub's own.
  let where: URL;
  try {
    where = new URL(verificationUri);
  } catch {
    throw new SignInError(502, 'GitHub sent an answer the console couldn’t read.');
  }
  if (where.origin !== GITHUB_ORIGIN) throw new SignInError(502, 'GitHub sent an answer the console couldn’t read.');
  return { deviceCode, userCode, verificationUri: where.href, expiresIn, interval };
}

/** GitHub's answer to one check on a sign-in: the token once it's authorized, or why there isn't one yet. */
export function readTokenPoll(data: unknown): TokenPoll {
  if (!isRecord(data)) throw new SignInError(502, 'GitHub sent an answer the console couldn’t read.');
  if (typeof data.access_token === 'string') return readIssuedToken(data);
  switch (data.error) {
    case 'authorization_pending':
      return { status: 'pending' };
    case 'slow_down':
      return { status: 'slow_down', interval: typeof data.interval === 'number' ? data.interval : undefined };
    case 'expired_token':
      return { status: 'expired' };
    case 'access_denied':
      return { status: 'denied' };
    default:
      throw signInFailure(typeof data.error === 'string' ? data.error : '');
  }
}

function readIssuedToken(data: Record<string, unknown>): IssuedToken {
  if (typeof data.access_token !== 'string' || !ACCESS_TOKEN.test(data.access_token)) {
    throw new SignInError(502, 'GitHub sent a token the console couldn’t read.');
  }
  const scopes = typeof data.scope === 'string' ? data.scope.split(/[,\s]+/).filter(Boolean) : [];
  const issued: IssuedToken = { status: 'authorized', token: data.access_token, scopes };
  const { expires_in: expiresIn, refresh_token: refreshToken } = data;
  if (typeof expiresIn === 'number' && expiresIn > 0 && typeof refreshToken === 'string' && REFRESH_TOKEN.test(refreshToken)) {
    issued.expiresIn = expiresIn;
    issued.refreshToken = refreshToken;
  }
  return issued;
}

/** GitHub's answer to renewing an expiring token: the new token, or why it can't be renewed. */
export function readRenewal(data: unknown): IssuedToken {
  if (!isRecord(data)) throw new SignInError(502, 'GitHub sent an answer the console couldn’t read.');
  if (typeof data.access_token === 'string') return readIssuedToken(data);
  if (data.error === 'bad_refresh_token') throw new SignInError(401, 'Your GitHub login expired. Log in again.');
  throw signInFailure(typeof data.error === 'string' ? data.error : '');
}

function signInFailure(error: string): SignInError {
  if (error === 'device_flow_disabled') {
    return new SignInError(409, 'The console’s OAuth App doesn’t allow device sign-in. Turn on Enable Device Flow in its settings on GitHub.');
  }
  if (error === 'Not Found' || error === 'incorrect_client_credentials') {
    return new SignInError(409, 'GitHub doesn’t recognize the console’s OAuth App. Check the client ID it’s set up with.');
  }
  if (error === 'incorrect_device_code') return new SignInError(400, 'GitHub doesn’t recognize this sign-in code. Get a new one.');
  return new SignInError(502, 'GitHub couldn’t start the sign-in. Try again.');
}

async function readCapped(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new SignInError(502, 'GitHub sent an answer the console couldn’t read.');
  try {
    return JSON.parse(text);
  } catch {
    throw new SignInError(502, 'GitHub sent an answer the console couldn’t read.');
  }
}

function sendData(response: ServerResponse, data: unknown): void {
  const payload = Buffer.from(JSON.stringify(data));
  response.statusCode = 200;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('content-length', payload.length);
  response.end(payload);
}

/**
 * Signs people in with GitHub through the device flow, for the console's own OAuth App: it asks github.com for a code
 * the person enters at github.com/login/device, then checks until they've authorized it. The token goes straight to
 * the page, which keeps it in memory like a pasted one, and renews it there when the app issues expiring tokens; this
 * server never stores or logs tokens. Only github.com's two sign-in endpoints are called, with no redirects followed.
 */
export function createGitHubSignIn(fetchImpl: FetchLike = fetch, env: Record<string, string | undefined> = process.env) {
  const ask = async (path: string, body: Record<string, string>): Promise<unknown> => {
    const upstream = await fetchImpl(`${GITHUB_ORIGIN}${path}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    // GitHub answers an unknown client ID with 404 and a JSON error, which the readers turn into a message.
    if (!upstream.ok && upstream.status !== 404 && upstream.status !== 400) {
      throw new SignInError(502, `GitHub couldn’t sign you in right now (HTTP ${upstream.status}). Try again.`);
    }
    return readCapped(upstream);
  };

  return async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const guardError = guardRequest(request.headers);
      if (guardError) return sendJson(response, 403, guardError);
      const url = new URL(request.url ?? '', 'http://localhost');
      if (url.search) return sendJson(response, 400, 'Query parameters are not allowed for this route.');
      const route = url.pathname.slice(SIGN_IN_PREFIX.length);
      const clientId = signInClientId(env);

      if (route === '' || route === '/') {
        if (request.method !== 'GET') {
          response.setHeader('allow', 'GET');
          return sendJson(response, 405, 'Only GET is allowed for this route.');
        }
        return sendData(response, { available: clientId !== null });
      }
      if (route !== '/device' && route !== '/token' && route !== '/refresh') return sendJson(response, 404, 'Unknown API route.');
      if (request.method !== 'POST') {
        response.setHeader('allow', 'POST');
        return sendJson(response, 405, 'Only POST is allowed for this route.');
      }
      if (!clientId) return sendJson(response, 409, 'GitHub sign-in isn’t set up for this console. Sign in with a token instead.');

      if (route === '/device') {
        return sendData(response, readDeviceCode(await ask('/login/device/code', { client_id: clientId, scope: SIGN_IN_SCOPES })));
      }

      const body = await readJsonBody(request);
      if (!body.ok) return sendJson(response, body.status, body.message);
      if (route === '/refresh') {
        // Tokens from the device flow renew with the client ID alone, no secret.
        const { refreshToken } = JSON.parse(body.body) as { refreshToken?: unknown };
        if (typeof refreshToken !== 'string' || !REFRESH_TOKEN.test(refreshToken)) return sendJson(response, 400, 'A refresh token is required.');
        return sendData(
          response,
          readRenewal(
            await ask('/login/oauth/access_token', { client_id: clientId, grant_type: 'refresh_token', refresh_token: refreshToken }),
          ),
        );
      }
      const { deviceCode } = JSON.parse(body.body) as { deviceCode?: unknown };
      if (typeof deviceCode !== 'string' || !DEVICE_CODE.test(deviceCode)) return sendJson(response, 400, 'A sign-in code is required.');
      const poll = readTokenPoll(
        await ask('/login/oauth/access_token', {
          client_id: clientId,
          device_code: deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      );
      return sendData(response, poll);
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof SignInError) return sendJson(response, error.status, error.message);
      const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
      sendJson(response, timedOut ? 504 : 502, timedOut ? 'GitHub took too long to answer. Try again.' : 'Couldn’t reach GitHub to sign in.');
    }
  };
}

type Middlewares = ViteDevServer['middlewares'];

/** Serves GitHub sign-in from the Vite dev and preview servers. */
export function githubSignIn(): Plugin {
  const handle = createGitHubSignIn();
  const mount = (middlewares: Middlewares) => {
    middlewares.use((request, response, next) => {
      const url = request.url ?? '';
      if (url !== SIGN_IN_PREFIX && !url.startsWith(`${SIGN_IN_PREFIX}/`) && !url.startsWith(`${SIGN_IN_PREFIX}?`)) {
        next();
        return;
      }
      void handle(request, response);
    });
  };
  return {
    name: 'automation-console:github-sign-in',
    configureServer(server) {
      mount(server.middlewares);
    },
    configurePreviewServer(server) {
      mount(server.middlewares);
    },
  };
}
