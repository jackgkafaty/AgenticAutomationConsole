import { afterEach, describe, expect, it, vi } from 'vitest';
import { testClient } from '../api/testClient';
import type { BypassActor, Repository } from '../api/types';
import { COPILOT_CLOUD_AGENT_APP_ID, newCopilotBypassOptions, setCopilotBypass } from './copilotBypass';

const USER = 1;
const SOMEONE_ELSE = 2;
const repo = { id: 1, name: 'REPO', full_name: 'OWNER/REPO', owner: { login: 'OWNER' }, private: true } as Repository;
const team = (id: number): BypassActor => ({ actor_type: 'Team', actor_id: id, bypass_mode: 'always' });
const copilot = (bypass_mode = 'always'): BypassActor => ({ actor_type: 'Integration', actor_id: COPILOT_CLOUD_AGENT_APP_ID, bypass_mode });

type Save = (actorId: number, actors: BypassActor[], visible?: boolean) => void;
interface Hooks {
  /** Runs once, right before this app's write lands. */
  beforeFirstWrite?: (save: Save) => void;
  /** Runs on each read of the history, counting the reads before and after this app's write separately. */
  onHistoryRead?: (read: { written: boolean; count: number }) => void;
  /** Keeps this app's own versions out of the history, as if it lagged. */
  hideOwnWrites?: boolean;
}

/** One repository ruleset and its history, answering the requests setCopilotBypass makes. */
function rulesetServer(initial: BypassActor[], hooks: Hooks = {}) {
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  let current = initial;
  let updatedAt = new Date(clock).toISOString();
  type Version = { version_id: number; actor: { id: number }; updated_at: string; state: { bypass_actors: BypassActor[] }; visible: boolean };
  const versions: Version[] = [{ version_id: 1, actor: { id: SOMEONE_ELSE }, updated_at: updatedAt, state: { bypass_actors: initial }, visible: true }];
  const save: Save = (actorId, actors, visible = true) => {
    clock += 100;
    current = actors;
    updatedAt = new Date(clock).toISOString();
    // GitHub stamps the version a fraction of a second after the ruleset.
    versions.push({ version_id: versions.length + 1, actor: { id: actorId }, updated_at: new Date(clock + 150).toISOString(), state: { bypass_actors: actors }, visible });
  };
  let beforeWrite = hooks.beforeFirstWrite;
  let written = false;
  const reads = { before: 0, after: 0 };
  const path = '/repos/OWNER/REPO/rulesets';
  const ruleset = () => ({ id: 1, name: 'main', bypass_actors: current, updated_at: updatedAt });
  const server = testClient((method, url, body) => {
    if (url === path) return [{ id: 1, name: 'main', source_type: 'Repository', source: 'OWNER/REPO' }];
    if (url === `${path}/1` && method === 'GET') return ruleset();
    if (url === `${path}/1` && method === 'PUT') {
      beforeWrite?.(save);
      beforeWrite = undefined;
      save(USER, (body as { bypass_actors: BypassActor[] }).bypass_actors, !hooks.hideOwnWrites);
      written = true;
      return ruleset();
    }
    if (url === `${path}/1/history`) {
      const count = written ? (reads.after += 1) : (reads.before += 1);
      hooks.onHistoryRead?.({ written, count });
      return versions.filter((version) => version.visible).map(({ version_id, actor, updated_at }) => ({ version_id, actor, updated_at })).reverse();
    }
    const version = versions.find((entry) => url === `${path}/1/history/${entry.version_id}`);
    if (version) return version;
    throw new Error(`Unexpected request: ${method} ${url}`);
  });
  const writes = () =>
    server.requests.flatMap((request) => (request.method === 'PUT' ? [(request.body as { bypass_actors: BypassActor[] }).bypass_actors] : []));
  const revealAll = () => versions.forEach((version) => (version.visible = true));
  return { client: server.client, writes, revealAll };
}

const options = () => newCopilotBypassOptions({ organization: false, enterprise: false, actorId: USER });

async function withFakeTimers<T>(run: () => Promise<T>): Promise<T> {
  vi.useFakeTimers();
  const pending = run();
  await vi.runAllTimersAsync();
  return pending;
}

describe('setCopilotBypass', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports what it undid when someone else changed the list at the same moment, and writes nothing more', async () => {
    // Between this app's read and its write, someone else removes team 2 and adds team 3.
    const server = rulesetServer([team(1), team(2)], { beforeFirstWrite: (save) => save(SOMEONE_ELSE, [team(1), team(3)]) });

    const result = await withFakeTimers(() => setCopilotBypass(server.client, repo, true, options(), {}));

    expect(server.writes()).toEqual([[team(1), team(2), copilot()]]);
    expect(result).toMatchObject({ failed: false, needsReview: true });
    expect(result.detail).toContain('removed Team 2');
    expect(result.detail).toContain('added Team 3');
  });

  it('doesn’t take a change the same account made elsewhere for its own write', async () => {
    // The same account removes team 2 from somewhere else, and this app's own version hasn't reached the history.
    const server = rulesetServer([team(1), team(2)], { beforeFirstWrite: (save) => save(USER, [team(1)]), hideOwnWrites: true });

    const result = await withFakeTimers(() => setCopilotBypass(server.client, repo, true, options(), {}));

    expect(server.writes()).toHaveLength(1);
    expect(result).toMatchObject({ failed: false, needsReview: true });
  });

  it('doesn’t settle on an earlier matching write while the history is still catching up', async () => {
    // Elsewhere, the same account writes the very list this app will, then someone else removes team 2. Only that
    // first write shows at first.
    const server = rulesetServer([team(1), team(2)], {
      beforeFirstWrite: (save) => {
        save(USER, [team(1), team(2), copilot()]);
        save(SOMEONE_ELSE, [team(1), copilot()], false);
      },
      hideOwnWrites: true,
      onHistoryRead: ({ written, count }) => {
        if (written && count === 2) server.revealAll();
      },
    });

    const result = await withFakeTimers(() => setCopilotBypass(server.client, repo, true, options(), {}));

    expect(server.writes()).toHaveLength(1);
    expect(result).toMatchObject({ failed: false, needsReview: true });
  });

  it('writes nothing once the run is stopped before its write', async () => {
    const stop = new AbortController();
    const server = rulesetServer([team(1)], { onHistoryRead: ({ written }) => !written && stop.abort() });

    await expect(setCopilotBypass(server.client, repo, true, options(), { waitSignal: stop.signal })).rejects.toThrow('Aborted');
    expect(server.writes()).toHaveLength(0);
  });

  it('still reports a write when the run is stopped while the write is checked', async () => {
    const stop = new AbortController();
    const server = rulesetServer([team(1)], { hideOwnWrites: true, onHistoryRead: ({ written }) => written && stop.abort() });

    const result = await setCopilotBypass(server.client, repo, true, options(), { waitSignal: stop.signal });

    expect(server.writes()).toHaveLength(1);
    expect(result).toMatchObject({ failed: false, needsReview: true });
  });
});
