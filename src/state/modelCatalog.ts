import { useEffect, useState } from 'react';
import { type GitHubClient, GitHubApiError } from '../api/client';
import { describeError } from '../api/errors';
import { getModelPolicies } from '../api/github';
import { CLOUD_AGENT_MODELS, type ModelOption, organizationPolicyModels, policyPickerModels } from '../lib/models';

export interface ModelCatalog {
  status: 'loading' | 'ready';
  /** `organization`: from the organization's model policy. `published`: GitHub didn't return it, so every model is listed. */
  source: 'organization' | 'published';
  /** Models the picker offers, named exactly as GitHub's policy names them. */
  options: readonly ModelOption[];
  /** Models the policy lists but doesn't enable. The picker shows them grayed out. */
  disabled: readonly ModelOption[];
  notice?: string;
}

const LOADING: ModelCatalog = { status: 'loading', source: 'published', options: CLOUD_AGENT_MODELS, disabled: [] };

/** Quotes GitHub's own answer, so the reason is GitHub's, not the console's. */
function notice(org: string, error: unknown): string {
  const answer = error instanceof GitHubApiError ? `${error.status}: “${error.message}”` : describeError(error);
  const listed = `GitHub didn’t return ${org}’s model policy (${answer}), so every model Copilot cloud agent supports is listed.`;
  if (error instanceof GitHubApiError && error.status === 403) {
    return `${listed} GitHub returns it to organization owners: fine-grained tokens need the Administration organization permission (read and write), and classic tokens need the admin:org or repo scope.`;
  }
  return listed;
}

/** The organization's model policy: which models it enables and disables, by the names GitHub uses. */
async function loadModelCatalog(client: GitHubClient, org: string): Promise<ModelCatalog> {
  try {
    const { enabled, disabled } = policyPickerModels(organizationPolicyModels(await getModelPolicies(client, org)));
    return { status: 'ready', source: 'organization', options: enabled, disabled };
  } catch (error) {
    return { status: 'ready', source: 'published', options: CLOUD_AGENT_MODELS, disabled: [], notice: notice(org, error) };
  }
}

// One load per signed-in client and organization, started when the organization loads and shared by every flow.
const loads = new WeakMap<GitHubClient, Map<string, Promise<ModelCatalog>>>();

function catalogFor(client: GitHubClient, org: string): Promise<ModelCatalog> {
  let byOrg = loads.get(client);
  if (!byOrg) {
    byOrg = new Map();
    loads.set(client, byOrg);
  }
  const key = org.toLowerCase();
  let load = byOrg.get(key);
  if (!load) {
    load = loadModelCatalog(client, org);
    byOrg.set(key, load);
  }
  return load;
}

/** Starts reading the organization's model policy as soon as it's connected, so the model picker is ready. */
export function prefetchModelCatalog(client: GitHubClient, org: string): void {
  void catalogFor(client, org);
}

export function useModelCatalog(client: GitHubClient, org: string): ModelCatalog {
  const [catalog, setCatalog] = useState<{ key: string; value: ModelCatalog } | null>(null);
  const key = org.toLowerCase();
  useEffect(() => {
    let current = true;
    void catalogFor(client, org).then((value) => {
      if (current) setCatalog({ key, value });
    });
    return () => {
      current = false;
    };
  }, [client, org, key]);
  return catalog?.key === key ? catalog.value : LOADING;
}
