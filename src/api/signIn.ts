import { CompanionUnavailableError, GitHubApiError, isAbortError } from './client';

const SIGN_IN_BASE = '/api/sign-in/github';

/** A sign-in started with GitHub: the code to enter, where, for how long, and how often to check on it. */
export interface DeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  /** Seconds the code stays valid. */
  expiresIn: number;
  /** Seconds to wait between checks. */
  interval: number;
}

/** A token GitHub issued; an OAuth App with expiring tokens adds when it expires and how to renew it. */
export interface IssuedToken {
  status: 'authorized';
  token: string;
  scopes: string[];
  /** Seconds until the token expires. */
  expiresIn?: number;
  refreshToken?: string;
}

export type SignInCheck =
  | IssuedToken
  | { status: 'pending' }
  | { status: 'slow_down'; interval?: number }
  | { status: 'expired' }
  | { status: 'denied' };

async function local<T>(path: string, method: 'GET' | 'POST', body: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(`${SIGN_IN_BASE}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        'X-Automation-Console': '1',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      cache: 'no-store',
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
    });
    text = await response.text();
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw error;
    throw new CompanionUnavailableError();
  }
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = { message: text.slice(0, 300) };
  }
  if (!response.ok) throw new GitHubApiError(response.status, response.headers, data);
  return data as T;
}

/** Whether this console has an OAuth App to sign in to GitHub with. */
export async function isGitHubSignInAvailable(signal?: AbortSignal): Promise<boolean> {
  const data = await local<{ available?: unknown }>('', 'GET', undefined, signal);
  return data?.available === true;
}

/** Asks GitHub for a code to enter at github.com/login/device. */
export function startGitHubSignIn(signal?: AbortSignal): Promise<DeviceCode> {
  return local<DeviceCode>('/device', 'POST', undefined, signal);
}

/** Renews an expiring token from Login with GitHub. Its refresh token stops working once used. */
export function renewGitHubSignIn(refreshToken: string): Promise<IssuedToken> {
  return local<IssuedToken>('/refresh', 'POST', { refreshToken });
}

/** Checks once whether the code has been entered and the console authorized. */
export function checkGitHubSignIn(deviceCode: string, signal?: AbortSignal): Promise<SignInCheck> {
  return local<SignInCheck>('/token', 'POST', { deviceCode }, signal);
}
