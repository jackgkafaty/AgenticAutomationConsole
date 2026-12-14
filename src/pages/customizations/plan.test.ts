import { describe, expect, it } from 'vitest';
import { GitHubApiError, type GitHubClient } from '../../api/client';
import type { Repository } from '../../api/types';
import { ALREADY_SET, setValuesTasks } from './plan';

const repo = (name: string, id: number) => ({ id, name, full_name: `org/${name}`, html_url: '' }) as Repository;

/** Records each batch the tasks send, and rejects one the way GitHub does when it names a repository. */
function recordingClient(rejected?: string) {
  const sent: string[][] = [];
  const client = {
    request: async (_method: string, _path: string, options: { body?: { repository_names?: string[] } }) => {
      const names = options.body?.repository_names ?? [];
      sent.push(names);
      if (rejected && names.includes(rejected)) {
        throw new GitHubApiError(422, new Headers(), { message: `Repository name not found: ${rejected}` });
      }
      return { data: undefined, status: 204, headers: new Headers() };
    },
  } as unknown as GitHubClient;
  return { client, sent };
}

describe('setValuesTasks', () => {
  it('sends repositories started together 30 to a request, and none for those already set', async () => {
    const { client, sent } = recordingClient();
    const change = Array.from({ length: 65 }, (_, index) => repo(`r${index}`, index));
    const written: string[] = [];
    const tasks = setValuesTasks(client, 'org', change, [repo('same', 99)], [{ property_name: 'p', value: 'true' }], (repos) =>
      written.push(...repos.map((entry) => entry.name)),
    );

    const results = await Promise.all(tasks.map((task) => task.run({})));

    expect(sent.map((batch) => batch.length)).toEqual([30, 30, 5]);
    expect(written).toHaveLength(65);
    expect(results.at(-1)).toEqual({ status: 'skipped', detail: ALREADY_SET });
    expect(results.slice(0, 65).every((result) => result.status === 'succeeded')).toBe(true);
  });

  it('fails only the repository GitHub names and sends the rest of its batch again', async () => {
    const { client, sent } = recordingClient('b');
    const tasks = setValuesTasks(client, 'org', [repo('a', 1), repo('b', 2), repo('c', 3)], [], [{ property_name: 'p', value: 'x' }], () => {});

    const results = await Promise.all(tasks.map((task) => task.run({})));

    expect(sent).toEqual([
      ['a', 'b', 'c'],
      ['a', 'c'],
    ]);
    expect(results.map((result) => result.status)).toEqual(['succeeded', 'failed', 'succeeded']);
  });
});
