import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createGitHubSignIn,
  DEFAULT_CLIENT_ID,
  readDeviceCode,
  readRenewal,
  readTokenPoll,
  SIGN_IN_SCOPES,
  signInClientId,
} from './githubSignIn';

// GitHub's own example values from its device flow documentation.
const DEVICE = {
  device_code: '3584d83530557fdd1f46af8289938c8ef79f9dc5',
  user_code: 'WDJB-MJHT',
  verification_uri: 'https://github.com/login/device',
  expires_in: 900,
  interval: 5,
};
const TOKEN = 'gho_16C7e42F292c6912E7710c838347Ae178B4a';
const REFRESH = 'ghr_1B4a2e77838347a7E420ce178F2E7c6912E169246c34E1ccbF66C46812d16D5B1A9Dc86A1498';

describe('signInClientId', () => {
  it('uses the console’s own OAuth App unless another is configured, and none when that’s malformed', () => {
    expect(signInClientId({})).toBe(DEFAULT_CLIENT_ID);
    expect(signInClientId({ AAC_GITHUB_CLIENT_ID: ' Iv1.8a61f9b3a7aba766 ' })).toBe('Iv1.8a61f9b3a7aba766');
    expect(signInClientId({ AAC_GITHUB_CLIENT_ID: 'id with spaces' })).toBeNull();
  });
});

describe('readDeviceCode', () => {
  it('takes the code, where to enter it, and how often to check', () => {
    expect(readDeviceCode(DEVICE)).toEqual({
      deviceCode: DEVICE.device_code,
      userCode: 'WDJB-MJHT',
      verificationUri: 'https://github.com/login/device',
      expiresIn: 900,
      interval: 5,
    });
  });

  it('refuses an address that isn’t GitHub’s, and explains an app that can’t use the device flow', () => {
    expect(() => readDeviceCode({ ...DEVICE, verification_uri: 'https://github.com.evil.example/login/device' })).toThrow();
    expect(() => readDeviceCode({ error: 'device_flow_disabled' })).toThrow(/Enable Device Flow/);
    expect(() => readDeviceCode({ error: 'Not Found' })).toThrow(/doesn’t recognize the console’s OAuth App/);
  });
});

describe('readTokenPoll', () => {
  it('passes on the token with its scopes, or why there isn’t one yet', () => {
    expect(readTokenPoll({ access_token: TOKEN, token_type: 'bearer', scope: 'repo,read:org' })).toEqual({
      status: 'authorized',
      token: TOKEN,
      scopes: ['repo', 'read:org'],
    });
    expect(readTokenPoll({ error: 'authorization_pending' })).toEqual({ status: 'pending' });
    expect(readTokenPoll({ error: 'slow_down', interval: 10 })).toEqual({ status: 'slow_down', interval: 10 });
    expect(readTokenPoll({ error: 'expired_token' })).toEqual({ status: 'expired' });
    expect(readTokenPoll({ error: 'access_denied' })).toEqual({ status: 'denied' });
    expect(() => readTokenPoll({ access_token: 'not a token' })).toThrow();
  });

  it('passes on when an expiring token expires and how to renew it', () => {
    const issued = { access_token: TOKEN, expires_in: 28800, refresh_token: REFRESH, refresh_token_expires_in: 15897600, scope: 'repo,gist' };
    expect(readTokenPoll(issued)).toEqual({ status: 'authorized', token: TOKEN, scopes: ['repo', 'gist'], expiresIn: 28800, refreshToken: REFRESH });
    expect(readRenewal(issued)).toMatchObject({ token: TOKEN, refreshToken: REFRESH });
    expect(() => readRenewal({ error: 'bad_refresh_token' })).toThrow(/Log in again/);
  });
});

describe('createGitHubSignIn', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  async function start(fetchImpl: (url: string, init: RequestInit) => Promise<Response>, env: Record<string, string>) {
    server = createServer(createGitHubSignIn(fetchImpl, env));
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/sign-in/github`;
  }

  it('refuses other pages, other methods, and sign-in without an app, before asking GitHub', async () => {
    let called = false;
    const url = await start(async () => {
      called = true;
      return new Response('{}');
    }, { AAC_GITHUB_CLIENT_ID: 'not a client id' });
    const app = { 'x-automation-console': '1' };

    const otherPage = await fetch(`${url}/device`, { method: 'POST' });
    const read = await fetch(`${url}/device`, { headers: app });
    const query = await fetch(`${url}/device?client_id=x`, { method: 'POST', headers: app });
    const unset = await fetch(`${url}/device`, { method: 'POST', headers: app });
    const available = await fetch(url, { headers: app });

    expect([otherPage.status, read.status, query.status, unset.status]).toEqual([403, 405, 400, 409]);
    expect(await available.json()).toEqual({ available: false });
    expect(called).toBe(false);
  });

  it('asks github.com for a code with the app’s client ID, then checks it, following no redirects', async () => {
    const calls: { url: string; body: unknown; redirect?: RequestInit['redirect'] }[] = [];
    const url = await start(
      async (target, init) => {
        calls.push({ url: target, body: JSON.parse(String(init.body)), redirect: init.redirect });
        if (target.endsWith('/login/device/code')) return Response.json(DEVICE);
        const sent = JSON.parse(String(init.body)) as { grant_type: string };
        return Response.json(
          sent.grant_type === 'refresh_token'
            ? { access_token: TOKEN, expires_in: 28800, refresh_token: REFRESH, scope: 'repo' }
            : { error: 'authorization_pending' },
        );
      },
      { AAC_GITHUB_CLIENT_ID: 'Iv1.8a61f9b3a7aba766' },
    );
    const headers = { 'x-automation-console': '1', 'content-type': 'application/json' };

    const code = await fetch(`${url}/device`, { method: 'POST', headers });
    const check = await fetch(`${url}/token`, { method: 'POST', headers, body: JSON.stringify({ deviceCode: DEVICE.device_code }) });
    const badCode = await fetch(`${url}/token`, { method: 'POST', headers, body: JSON.stringify({ deviceCode: '../x' }) });

    expect(code.status).toBe(200);
    expect(await check.json()).toEqual({ status: 'pending' });
    expect(badCode.status).toBe(400);
    const renewal = await fetch(`${url}/refresh`, { method: 'POST', headers, body: JSON.stringify({ refreshToken: REFRESH }) });
    expect(renewal.status).toBe(200);
    expect(calls).toEqual([
      {
        url: 'https://github.com/login/device/code',
        body: { client_id: 'Iv1.8a61f9b3a7aba766', scope: SIGN_IN_SCOPES },
        redirect: 'error',
      },
      {
        url: 'https://github.com/login/oauth/access_token',
        body: {
          client_id: 'Iv1.8a61f9b3a7aba766',
          device_code: DEVICE.device_code,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        },
        redirect: 'error',
      },
      {
        url: 'https://github.com/login/oauth/access_token',
        body: { client_id: 'Iv1.8a61f9b3a7aba766', grant_type: 'refresh_token', refresh_token: REFRESH },
        redirect: 'error',
      },
    ]);
  });
});
