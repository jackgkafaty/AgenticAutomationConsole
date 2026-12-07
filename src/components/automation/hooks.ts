import { useCallback, useEffect, useState } from 'react';
import type { GitHubClient } from '../../api/client';
import { describeError } from '../../api/errors';
import { listAvailableTools, listAvailableTriggers, listRepoAutomations } from '../../api/github';
import type { Automation, ToolCatalog, TriggerDefinition } from '../../api/types';

export interface RepoCapabilities {
  status: 'idle' | 'loading' | 'ready';
  repoName: string | null;
  triggers: TriggerDefinition[] | null;
  tools: ToolCatalog | null;
  automations: Automation[] | null;
  triggersError?: string;
  toolsError?: string;
  /** Loads everything again, for example after a network problem. */
  retry: () => void;
}

type LoadedCapabilities = Omit<RepoCapabilities, 'retry'> & { attempt: number };

const IDLE: LoadedCapabilities = { status: 'idle', repoName: null, triggers: null, tools: null, automations: null, attempt: 0 };

/** Loads the triggers, tools, and existing automations GitHub reports for one repository. */
export function useRepoCapabilities(client: GitHubClient, fullName: string | null): RepoCapabilities {
  const [loaded, setLoaded] = useState<LoadedCapabilities>(IDLE);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (!fullName) return;
    const [owner = '', repo = ''] = fullName.split('/');
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void Promise.allSettled([
      listAvailableTriggers(client, owner, repo, options),
      listAvailableTools(client, owner, repo, options),
      listRepoAutomations(client, owner, repo, options),
    ]).then(([triggers, tools, automations]) => {
      if (controller.signal.aborted) return;
      setLoaded({
        status: 'ready',
        attempt,
        repoName: fullName,
        triggers: triggers.status === 'fulfilled' ? triggers.value : null,
        tools: tools.status === 'fulfilled' ? tools.value : null,
        automations: automations.status === 'fulfilled' ? automations.value : null,
        triggersError: triggers.status === 'rejected' ? describeError(triggers.reason, 'automations') : undefined,
        toolsError: tools.status === 'rejected' ? describeError(tools.reason, 'automations') : undefined,
      });
    });
    return () => controller.abort();
  }, [client, fullName, attempt]);

  if (!fullName) return { ...IDLE, retry };
  if (loaded.repoName !== fullName || loaded.attempt !== attempt) return { ...IDLE, status: 'loading', repoName: fullName, retry };
  return { ...loaded, retry };
}
