import { useCallback, useEffect, useState } from 'react';
import { type GitHubClient, GitHubApiError, isAbortError } from '../../api/client';
import { describeError } from '../../api/errors';
import { getModelPolicies, listAvailableTools, listAvailableTriggers, listRepoAutomations } from '../../api/github';
import type { Automation, ToolCatalog, TriggerDefinition } from '../../api/types';
import { applyModelPolicy, AUTO_MODEL_NAME, CLOUD_AGENT_MODELS, type ModelOption } from '../../lib/models';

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

export interface ModelCatalog {
  status: 'loading' | 'ready';
  /** `policy`: the organization's model policy was read. `published`: it couldn't be, so which models are enabled isn't known. */
  source: 'policy' | 'published';
  /** Models the picker offers. */
  options: readonly ModelOption[];
  /** Supported models the organization's model policy disables. The picker shows them grayed out. */
  disabled: readonly ModelOption[];
  notice?: string;
}

/**
 * When the model policy couldn't be read, a model chosen by name may not be enabled for automations, and GitHub then
 * marks it unavailable. Copilot Fusion always picks an enabled one.
 */
export function unverifiedModelWarning(catalog: ModelCatalog, model: string): string | null {
  if (catalog.status !== 'ready' || catalog.source !== 'published' || !model || model === 'auto') return null;
  const name = catalog.options.find((option) => option.id === model)?.name ?? model;
  return `The console can’t confirm ${name} is enabled for automations in this organization. If it isn’t, GitHub marks it unavailable for the automation and asks for another model before saving it. ${AUTO_MODEL_NAME} always picks one that’s enabled.`;
}

/** GitHub's answer when an enterprise sets model policy through enterprise teams, which no organization token can read. */
const isEnterpriseTeamsMode = (error: unknown) =>
  error instanceof GitHubApiError && error.status === 404 && /enterprise[- ]teams/i.test(error.message);

export function policyNotice(org: string, error: unknown): string {
  if (isEnterpriseTeamsMode(error)) {
    return `${org}’s enterprise sets Copilot model policy through enterprise teams, which GitHub doesn’t show to organization tokens, so the console can’t tell which models are enabled for automations here. Every model Copilot cloud agent supports is listed.`;
  }
  const listed = `Showing every model Copilot cloud agent supports, because this token can’t read ${org}’s model policy, so models the organization disabled aren’t grayed out.`;
  if (error instanceof GitHubApiError && (error.status === 403 || error.status === 404)) {
    return `${listed} Only organization owners can read it: fine-grained tokens need the Administration organization permission (read and write), and classic tokens need the admin:org or repo scope.`;
  }
  return `${listed} GitHub answered: ${describeError(error)}`;
}

/** Uses the organization's model policy when the token can read it, otherwise GitHub's published cloud agent list. */
export function useModelCatalog(client: GitHubClient, org: string): ModelCatalog {
  const [catalog, setCatalog] = useState<ModelCatalog>({
    status: 'loading',
    source: 'published',
    options: CLOUD_AGENT_MODELS,
    disabled: [],
  });

  useEffect(() => {
    const controller = new AbortController();
    getModelPolicies(client, org, { signal: controller.signal })
      .then((policies) => {
        const { enabled, disabled } = applyModelPolicy(policies);
        setCatalog({ status: 'ready', source: 'policy', options: enabled, disabled });
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setCatalog({
          status: 'ready',
          source: 'published',
          options: CLOUD_AGENT_MODELS,
          disabled: [],
          notice: policyNotice(org, error),
        });
      });
    return () => controller.abort();
  }, [client, org]);

  return catalog;
}
