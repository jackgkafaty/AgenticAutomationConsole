import { describe, expect, it } from 'vitest';
import { GitHubApiError } from '../../api/client';
import { testClient } from '../../api/testClient';
import type { Repository } from '../../api/types';
import { newCopilotBypassOptions } from '../../lib/copilotBypass';
import { createAutomationTask } from './plan';

const USER = 1;
const repo = { id: 1, name: 'REPO', full_name: 'OWNER/REPO', owner: { login: 'OWNER' }, private: true } as Repository;
const payload = { name: 'Triage', prompt: 'Triage new issues', enabled: true, type: 'shared' as const };

/** The repository's automations, where every create request's connection drops after `created` decides what landed. */
function droppedCreates(created: () => object[]) {
  let posted = false;
  return testClient((method, url) => {
    if (url !== '/agents/repos/OWNER/REPO/automations') throw new Error(`Unexpected request: ${method} ${url}`);
    if (method === 'POST') {
      posted = true;
      throw new GitHubApiError(502, new Headers(), { message: 'Bad Gateway' });
    }
    return { automations: posted ? created() : [] };
  });
}

function run(client: Parameters<typeof createAutomationTask>[0]) {
  const bypass = newCopilotBypassOptions({ organization: false, enterprise: false, actorId: USER });
  return createAutomationTask(client, repo, payload, 'shared', USER, bypass).run({});
}

describe('createAutomationTask after a dropped connection', () => {
  it('claims nothing, even an automation like it that the same account created, and changes no bypass list', async () => {
    // Nothing ties it to the dropped request: another session of the same account could have created it.
    const { client, requests } = droppedCreates(() => [
      { id: 'B', name: 'Triage', type: 'shared', enabled: true, prompt: 'Triage new issues', created_by: { id: USER } },
    ]);

    const result = await run(client);

    expect(result).toMatchObject({ status: 'uncertain', resultId: 'B' });
    expect(requests.some((request) => request.path.includes('/rulesets'))).toBe(false);
  });

  it('never sends the create again when nothing shows', async () => {
    const { client, requests } = droppedCreates(() => []);

    const result = await run(client);

    expect(result.status).toBe('uncertain');
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(1);
  });
});
