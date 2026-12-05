import { describe, expect, it } from 'vitest';
import { GitHubApiError, type GitHubClient } from '../../api/client';
import { listOrgRepositories } from '../../api/github';
import type { Repository } from '../../api/types';
import { createEmptyDraft } from '../../lib/draft';
import { createAutomationTask, quickPlanCreate, refusedTools } from './plan';

type Handler = (method: string, path: string, query: Record<string, unknown>) => { data: unknown; link?: string };

function fakeClient(handler: Handler) {
  const calls: { method: string; path: string; query: Record<string, unknown> }[] = [];
  const client = {
    async request(method: string, path: string, options: { query?: Record<string, unknown> } = {}) {
      const query = options.query ?? {};
      calls.push({ method, path, query });
      const { data, link } = handler(method, path, query);
      return { data, status: 200, headers: new Headers(link ? { link } : {}) };
    },
  } as unknown as GitHubClient;
  return { client, calls };
}

const repo = (id: number, name: string): Repository => ({
  id,
  name,
  full_name: `octo/${name}`,
  owner: { login: 'octo' },
  private: true,
  html_url: `https://github.com/octo/${name}`,
});

const draft = { ...createEmptyDraft(), name: 'Triage', prompt: 'Label issues.' };

describe('quickPlanCreate', () => {
  it('plans every repository from one user-wide request', async () => {
    const { client, calls } = fakeClient(() => ({
      data: [
        { id: 'x', name: 'Triage', type: 'shared', repository: { id: 1, owner: 'octo', name: 'a' } },
        { id: 'y', name: 'Other', type: 'shared', repository: { id: 2, owner: 'octo', name: 'b' } },
        { id: 'z', name: 'Triage', type: 'shared', repository: { id: 99, owner: 'elsewhere', name: 'z' } },
      ],
    }));

    const rows = await quickPlanCreate(client, [repo(1, 'a'), repo(2, 'b'), repo(3, 'c')], draft, 'octo/a');

    expect(calls).toEqual([{ method: 'GET', path: '/agents/automations', query: { per_page: 100, type: 'shared' } }]);
    expect(rows.map((row) => [row.repo.name, row.action, row.existingId])).toEqual([
      ['a', 'exists', 'x'],
      ['b', 'create', undefined],
      ['c', 'create', undefined],
    ]);
  });

  it('blocks repositories that can’t hold triggers referencing another repository’s automations', async () => {
    const { client } = fakeClient(() => ({ data: [] }));
    const referencing = { ...draft, triggers: { automation_completed: { automation_ids: ['upstream'] } } };

    const rows = await quickPlanCreate(client, [repo(1, 'a'), repo(2, 'b')], referencing, 'octo/a');

    expect(rows.map((row) => row.action)).toEqual(['create', 'blocked']);
  });
});

describe('parallel pagination', () => {
  it('fetches the remaining pages once the last page is known and keeps page order', async () => {
    const { client, calls } = fakeClient((_method, _path, query) => {
      const page = Number(query.page ?? 1);
      return {
        data: [repo(page, `repo-${page}`)],
        link:
          page === 1
            ? '<https://api.github.com/organizations/7/repos?per_page=100&page=2>; rel="next", <https://api.github.com/organizations/7/repos?per_page=100&page=3>; rel="last"'
            : undefined,
      };
    });

    const repos = await listOrgRepositories(client, 'octo');

    expect(repos.map((entry) => entry.name)).toEqual(['repo-1', 'repo-2', 'repo-3']);
    expect(calls.map((call) => Number(call.query.page ?? 1)).sort()).toEqual([1, 2, 3]);
    expect(new Set(calls.map((call) => call.path))).toEqual(new Set(['/orgs/octo/repos']));
  });
});

describe('createAutomationTask', () => {
  const payload = { name: 'Triage', prompt: 'Label issues.', enabled: true, type: 'shared' as const };

  it('skips a repository that already has the automation, without writing', async () => {
    const { client, calls } = fakeClient(() => ({ data: { automations: [{ id: 'e1', name: 'Triage', type: 'shared' }] } }));

    const result = await createAutomationTask(client, repo(1, 'a'), payload, 'shared').run({});

    expect(result).toMatchObject({ status: 'skipped', resultId: 'e1' });
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('leaves out tools GitHub refuses in a repository and says so', async () => {
    const refusal = new GitHubApiError(422, new Headers(), {
      message:
        'tools ["github/list_dependabot_alerts" "github/get_secret_scanning_alert"]: bad request: security alert read tools are not enabled for this repository',
    });
    expect(refusedTools(refusal)).toEqual(['github/list_dependabot_alerts', 'github/get_secret_scanning_alert']);
    expect(refusedTools(new GitHubApiError(422, new Headers(), { message: 'tools ["x"]: unknown tool' }))).toEqual([]);

    const bodies: unknown[] = [];
    let posts = 0;
    const client = {
      async request(method: string, _path: string, options: { body?: unknown } = {}) {
        if (method === 'GET') return { data: { automations: [] }, status: 200, headers: new Headers() };
        bodies.push(options.body);
        posts += 1;
        if (posts === 1) throw refusal;
        return { data: { id: 'new', name: 'Triage', enabled: true }, status: 201, headers: new Headers() };
      },
    } as unknown as GitHubClient;
    const tools = ['github/issue_read', 'github/list_dependabot_alerts', 'github/get_secret_scanning_alert'];

    const result = await createAutomationTask(client, repo(1, 'a'), { ...payload, tools }, 'shared').run({});

    expect(result).toMatchObject({ status: 'succeeded', resultId: 'new' });
    expect(result.detail).toContain('Left out 2 tools this repository doesn’t allow');
    expect(bodies[1]).toMatchObject({ tools: ['github/issue_read'] });
  });

  it('creates when the fresh check finds nothing', async () => {
    const { client, calls } = fakeClient((method) =>
      method === 'POST' ? { data: { id: 'new', name: 'Triage', enabled: true } } : { data: { automations: [] } },
    );

    const result = await createAutomationTask(client, repo(1, 'a'), payload, 'shared').run({});

    expect(result).toMatchObject({ status: 'succeeded', resultId: 'new' });
    expect(calls.map((call) => call.method)).toEqual(['GET', 'POST']);
  });
});
