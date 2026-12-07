import type { GitHubClient } from './client';

export interface RecordedRequest {
  method: string;
  path: string;
  body: unknown;
}

/** For unit tests: a client whose requests `route` answers, without pacing, and a log of what was sent. */
export function testClient(route: (method: string, path: string, body: unknown) => unknown) {
  const requests: RecordedRequest[] = [];
  const client = {
    reserve: async () => {},
    request: async (method: string, path: string, options: { body?: unknown } = {}) => {
      requests.push({ method, path, body: options.body });
      return { data: route(method, path, options.body), status: 200, headers: new Headers() };
    },
  } as unknown as GitHubClient;
  return { client, requests };
}
