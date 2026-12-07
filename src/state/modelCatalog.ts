import { useEffect, useState } from 'react';
import { type GitHubClient, GitHubApiError } from '../api/client';
import { describeError } from '../api/errors';
import { findOrgEnterprise, getEnterpriseModelPolicies, getModelPolicies } from '../api/github';
import {
  CLOUD_AGENT_MODELS,
  enterprisePolicyModels,
  type ModelOption,
  organizationPolicyModels,
  policyPickerModels,
} from '../lib/models';

export interface ModelCatalog {
  status: 'loading' | 'ready';
  /**
   * Where enabled and disabled models come from: the organization's model policy, or the enterprise's when it sets model
   * policy through enterprise teams. `published`: GitHub didn't show either to this token, so every model the cloud
   * agent supports is listed.
   */
  source: 'organization' | 'enterprise' | 'published';
  /** The enterprise whose policy applies, when `source` is `enterprise`. */
  enterprise?: string;
  /** Models the picker offers, named exactly as GitHub's policy names them. */
  options: readonly ModelOption[];
  /** Models the policy lists but doesn't enable. The picker shows them grayed out. */
  disabled: readonly ModelOption[];
  notice?: string;
}

const LOADING: ModelCatalog = { status: 'loading', source: 'published', options: CLOUD_AGENT_MODELS, disabled: [] };

/** GitHub's answer for an organization whose enterprise sets model policy through enterprise teams. */
const isEnterpriseTeamsMode = (error: unknown) =>
  error instanceof GitHubApiError && error.status === 404 && /enterprise[- ]teams/i.test(error.message);

const isForbidden = (error: unknown) => error instanceof GitHubApiError && (error.status === 403 || error.status === 404);

const published = (notice: string): ModelCatalog => ({
  status: 'ready',
  source: 'published',
  options: CLOUD_AGENT_MODELS,
  disabled: [],
  notice,
});

function organizationNotice(org: string, error: unknown): string {
  const listed = `This token can’t read ${org}’s model policy, so every model the cloud agent supports is listed.`;
  if (isForbidden(error)) {
    return `${listed} It takes an organization owner’s token: fine-grained tokens need the Administration organization permission (read and write), and classic tokens need the admin:org or repo scope.`;
  }
  return `${listed} GitHub answered: ${describeError(error)}`;
}

function enterpriseNotice(org: string, enterprise: string | undefined, error?: unknown): string {
  const owner = enterprise ? `the ${enterprise} enterprise` : 'its enterprise';
  const listed = `${org}’s models are set by ${owner} through enterprise teams, and this token can’t read that policy, so every model the cloud agent supports is listed.`;
  if (!enterprise) return `${listed} GitHub didn’t show this token which enterprise it is.`;
  if (isForbidden(error)) {
    return `${listed} Reading it takes a token from an owner of the ${enterprise} enterprise, or someone it allows to read its AI controls, with the read:enterprise or copilot scope for a classic token.`;
  }
  return `${listed} GitHub answered: ${describeError(error)}`;
}

/**
 * Which models the organization enables, from the organization's model policy. When its enterprise sets model policy
 * through enterprise teams, GitHub doesn't give the organization's policy, so this reads the enterprise's.
 */
async function loadModelCatalog(client: GitHubClient, org: string): Promise<ModelCatalog> {
  try {
    const { enabled, disabled } = policyPickerModels(organizationPolicyModels(await getModelPolicies(client, org)));
    return { status: 'ready', source: 'organization', options: enabled, disabled };
  } catch (error) {
    if (!isEnterpriseTeamsMode(error)) return published(organizationNotice(org, error));
  }

  let enterprise: string | undefined;
  try {
    enterprise = await findOrgEnterprise(client, org);
  } catch {
    return published(enterpriseNotice(org, undefined));
  }
  if (!enterprise) return published(enterpriseNotice(org, undefined));
  try {
    const { enabled, disabled } = policyPickerModels(enterprisePolicyModels(await getEnterpriseModelPolicies(client, enterprise)));
    return { status: 'ready', source: 'enterprise', enterprise, options: enabled, disabled };
  } catch (error) {
    return published(enterpriseNotice(org, enterprise, error));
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
    load = loadModelCatalog(client, org).catch((error: unknown) => published(organizationNotice(org, error)));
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
