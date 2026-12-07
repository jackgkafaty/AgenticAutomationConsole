import { afterEach, describe, expect, it, vi } from 'vitest';
import { testClient } from '../api/testClient';
import type { Automation, AutomationPayload, Repository } from '../api/types';
import { saveAutomationEdit } from './automationSave';
import { buildUpdatePayload, draftFromAutomation } from './draft';

const USER = 1;
const SOMEONE_ELSE = 2;
const repo = { id: 1, name: 'REPO', full_name: 'OWNER/REPO', owner: { login: 'OWNER' }, private: true } as Repository;

/** One automation and its revisions, answering the requests saveAutomationEdit makes. */
function automationServer(initial: Automation, hooks: { beforeFirstWrite?: () => void; hideOwnWrites?: boolean } = {}) {
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  // GitHub stamps a revision with the exact time it gives the automation.
  let current: Automation = { ...initial, updated_at: new Date(clock).toISOString() };
  const revisions = [{ id: 'r1', revision_number: 1, editor: { id: SOMEONE_ELSE }, changed_at: current.updated_at, snapshot: current, visible: true }];
  const save = (editorId: number, change: AutomationPayload, visible = true) => {
    clock += 1_000;
    current = { ...current, ...change, updated_at: new Date(clock).toISOString() } as Automation;
    const number = revisions.length + 1;
    revisions.push({ id: `r${number}`, revision_number: number, editor: { id: editorId }, changed_at: current.updated_at, snapshot: current, visible });
  };
  const reveal = (number: number) => {
    const revision = revisions.find((entry) => entry.revision_number === number);
    if (revision) revision.visible = true;
  };
  let beforeWrite = hooks.beforeFirstWrite;
  const path = `/agents/repos/OWNER/REPO/automations/${initial.id}`;
  const server = testClient((method, url, body) => {
    if (url === `${path}/revisions`) return { revisions: revisions.filter((revision) => revision.visible).reverse() };
    if (url === path && method === 'GET') return current;
    if (url === path && method === 'PATCH') {
      beforeWrite?.();
      beforeWrite = undefined;
      save(USER, body as AutomationPayload, !hooks.hideOwnWrites);
      return current;
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  });
  return { client: server.client, requests: server.requests, save, reveal, current: () => current };
}

const automation = (fields: Partial<Automation>): Automation => ({
  id: 'A',
  name: 'Triage',
  type: 'shared',
  enabled: true,
  prompt: 'Triage new issues',
  require_actor_write_permission: false,
  ...fields,
});

describe('saveAutomationEdit', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes nothing when someone else changed a trigger’s write scope after the editor opened', async () => {
    const server = automationServer(automation({ triggers: { issue_opened: { query: 'is:open', write_scope: 'repository' } } }));
    const original = draftFromAutomation(server.current());
    server.save(SOMEONE_ELSE, { triggers: { issue_opened: { query: 'is:open', write_scope: 'trigger' } } });
    const edited = { ...original, triggers: { issue_opened: { query: 'is:open label:bug', write_scope: 'repository' } } };

    const result = await saveAutomationEdit(server.client, repo, 'A', original, buildUpdatePayload(original, edited), USER);

    expect(result.status).toBe('stale');
    expect(server.requests.some((request) => request.method === 'PATCH')).toBe(false);
  });

  it('doesn’t take a trigger change the same account saved elsewhere for this save', async () => {
    const server = automationServer(automation({ triggers: { issue_opened: { query: 'is:open' } } }), {
      hideOwnWrites: true,
      // From somewhere else, the same account narrows the same trigger, and this save hasn't reached the history.
      beforeFirstWrite: () => server.save(USER, { triggers: { issue_opened: { query: 'is:open label:security' } } }),
    });
    const original = draftFromAutomation(server.current());
    const payload = buildUpdatePayload(original, { ...original, triggers: { issue_opened: { query: 'is:open label:bug' } } });
    vi.useFakeTimers();

    const pending = saveAutomationEdit(server.client, repo, 'A', original, payload, USER);
    await vi.runAllTimersAsync();

    expect(await pending).toMatchObject({ status: 'saved', concurrent: { status: 'unconfirmed' } });
  });

  it('compares a change saved at the same moment with the version this save read, even when the history lagged', async () => {
    const server = automationServer(automation({ prompt: 'Triage new issues' }), {
      // Right before this save lands, the history catches up and someone else changes the prompt back.
      beforeFirstWrite: () => {
        server.reveal(2);
        server.save(SOMEONE_ELSE, { prompt: 'Triage new issues' });
      },
    });
    // The editor opens on a change the history doesn't show yet.
    server.save(SOMEONE_ELSE, { prompt: 'Label new issues' }, false);
    const original = draftFromAutomation(server.current());
    const payload = buildUpdatePayload(original, { ...original, prompt: 'Close stale issues' });

    const result = await saveAutomationEdit(server.client, repo, 'A', original, payload, USER);

    expect(result).toMatchObject({ status: 'saved', concurrent: { status: 'replaced', fields: ['prompt'] } });
  });

  it('doesn’t report a save that set the same value at the same moment', async () => {
    const server = automationServer(automation({ prompt: 'Triage new issues' }), {
      beforeFirstWrite: () => server.save(SOMEONE_ELSE, { prompt: 'Close stale issues' }),
    });
    const original = draftFromAutomation(server.current());
    const payload = buildUpdatePayload(original, { ...original, prompt: 'Close stale issues' });

    const result = await saveAutomationEdit(server.client, repo, 'A', original, payload, USER);

    expect(result).toMatchObject({ status: 'saved', concurrent: null });
  });
});
