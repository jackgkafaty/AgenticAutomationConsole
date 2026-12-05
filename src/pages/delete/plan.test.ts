import { describe, expect, it } from 'vitest';
import type { GitHubClient } from '../../api/client';
import type { Automation, Repository } from '../../api/types';
import type { TaskResult } from '../../state/useJobRunner';
import { deleteAutomationTask, groupForReview } from './plan';

const repo = (name: string): Repository => ({
  id: name.length,
  name,
  full_name: `octo/${name}`,
  owner: { login: 'octo' },
  private: true,
  html_url: `https://github.com/octo/${name}`,
});

/** Answers GETs with the automation as GitHub has it now, and records DELETEs. */
function fakeClient(current: Record<string, Automation>) {
  const deleted: string[] = [];
  const client = {
    async request(method: string, path: string) {
      const id = path.split('/').pop() ?? '';
      if (method === 'DELETE') deleted.push(id);
      return { data: method === 'GET' ? current[id] : null, status: method === 'GET' ? 200 : 204, headers: new Headers() };
    },
  } as unknown as GitHubClient;
  return { client, deleted };
}

describe('delete', () => {
  it('deletes each selected automation by ID, even two in one repository, and leaves one renamed since selection', async () => {
    const triage: Automation = { id: 'a1', name: 'Triage', type: 'shared' };
    const docs: Automation = { id: 'a2', name: 'Docs', type: 'shared' };
    const audit: Automation = { id: 'a3', name: 'Audit', type: 'personal' };
    const { client, deleted } = fakeClient({ a1: triage, a2: docs, a3: { ...audit, name: 'Audit v2' } });

    const tasks = [triage, docs, audit].map((automation) => deleteAutomationTask(client, repo('api'), automation));
    const results: TaskResult[] = [];
    for (const task of tasks) results.push(await task.run({}));

    expect(tasks.map((task) => [task.key, task.label, task.subject])).toEqual([
      ['a1', 'octo/api', 'Triage'],
      ['a2', 'octo/api', 'Docs'],
      ['a3', 'octo/api', 'Audit'],
    ]);
    expect(results.map((result) => result.status)).toEqual(['succeeded', 'succeeded', 'skipped']);
    expect(results[2]?.detail).toBe('Renamed to “Audit v2” since you selected it, so it wasn’t deleted.');
    expect(deleted).toEqual(['a1', 'a2']);
  });

  it('groups the selection for review by name and type', () => {
    const item = (id: string, name: string, repoName: string, type: Automation['type'] = 'shared') => ({
      automation: { id, name, type },
      repo: repo(repoName),
    });

    const groups = groupForReview([
      item('1', 'Triage', 'web'),
      item('2', 'Triage', 'api'),
      item('3', 'Triage', 'api'),
      item('4', 'Triage', 'api', 'personal'),
      item('5', 'Docs', 'web'),
    ]);

    expect(groups.map(({ name, type, count, repositories }) => [name, type, count, repositories])).toEqual([
      ['Docs', 'shared', 1, ['octo/web']],
      ['Triage', 'personal', 1, ['octo/api']],
      ['Triage', 'shared', 3, ['octo/api', 'octo/web']],
    ]);
  });
});
