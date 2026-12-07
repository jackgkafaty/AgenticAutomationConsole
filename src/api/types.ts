export interface GitHubUser {
  login: string;
  id: number;
  name?: string | null;
  avatar_url: string;
  html_url: string;
}

export interface GitHubOrg {
  login: string;
  id: number;
  name?: string | null;
  description?: string | null;
  avatar_url: string;
  html_url: string;
}

export interface RepoPermissions {
  admin?: boolean;
  maintain?: boolean;
  push?: boolean;
  triage?: boolean;
  pull?: boolean;
}

export type RepoVisibility = 'public' | 'private' | 'internal';

export interface Repository {
  id: number;
  /** The global ID GraphQL looks repositories up by. */
  node_id?: string;
  name: string;
  full_name: string;
  owner: { login: string };
  private: boolean;
  visibility?: RepoVisibility;
  archived?: boolean;
  disabled?: boolean;
  fork?: boolean;
  description?: string | null;
  html_url: string;
  pushed_at?: string | null;
  permissions?: RepoPermissions;
}

export type AutomationType = 'personal' | 'shared';
export type TriggerValue = string | number | boolean | string[];
export type TriggerConfig = Record<string, TriggerValue>;

export interface Automation {
  id: string;
  name: string;
  /** Present in the user-wide automation list, which spans repositories. */
  repository?: { id: number; owner: string; name: string };
  enabled?: boolean;
  type?: AutomationType;
  prompt?: string;
  model?: string | null;
  reasoning_effort?: string | null;
  tools?: string[];
  triggers?: Record<string, TriggerConfig>;
  require_actor_write_permission?: boolean;
  continuous_history?: boolean;
  /** Who created it. */
  created_by?: { id?: number };
  created_at?: string;
  updated_at?: string;
}

export interface AutomationPayload {
  name?: string;
  prompt?: string;
  enabled?: boolean;
  type?: AutomationType;
  triggers?: Record<string, TriggerConfig>;
  model?: string;
  reasoning_effort?: string;
  tools?: string[];
  require_actor_write_permission?: boolean;
  continuous_history?: boolean;
}

/** GitHub's answer to a manual run: the run is accepted, and its task is created in the background. */
export interface AutomationRun {
  task_id: string;
  automation_id: string;
  event: string;
}

export type TriggerFieldSchema =
  | { type: 'string'; enum?: string[]; minLength?: number }
  | {
      type: 'array';
      items: { type: 'string'; enum?: string[]; minLength?: number };
      minItems?: number;
      maxItems?: number;
      uniqueItems?: boolean;
    }
  | { type: 'integer'; enum?: number[]; minimum?: number; maximum?: number }
  | { type: 'boolean' };

export interface TriggerField {
  id: string;
  label: string;
  required: boolean;
  description?: string;
  schema: TriggerFieldSchema;
}

export interface TriggerDefinition {
  id: string;
  title: string;
  description: string;
  fields: TriggerField[];
}

export interface ToolDefinition {
  id: string;
  title: string;
  description: string;
  scope?: 'read' | 'write';
}

export interface ToolGroup {
  id: string;
  title: string;
  tools: ToolDefinition[];
}

export interface McpServer {
  name: string;
  tools: { id: string }[];
  supports_wildcard: boolean;
}

export interface ToolCatalog {
  tool_groups: ToolGroup[];
  mcp_servers: McpServer[];
}

/** A ruleset as GitHub lists it for a repository, including the organization and enterprise rulesets that apply. */
export interface RulesetSummary {
  id: number;
  name: string;
  target?: string;
  enforcement?: string;
  source_type?: 'Repository' | 'Organization' | 'Enterprise';
  /** The repository's full name, the organization's login, or the enterprise's slug. */
  source?: string;
}

export interface BypassActor {
  actor_id: number | null;
  actor_type: string;
  bypass_mode?: string;
}

export interface Ruleset {
  id: number;
  name: string;
  target?: string;
  enforcement?: string;
  /** Only returned when the caller has write access to the ruleset. */
  bypass_actors?: BypassActor[];
  updated_at?: string;
}

/** One saved version in a ruleset's history. */
export interface RulesetVersion {
  version_id: number;
  /** Who saved it: a user's or app's ID. */
  actor_id: number | null;
  updated_at: string;
}

/** One saved revision of an automation, with the automation as it was then. */
export interface AutomationRevision {
  id: string;
  revision_number: number;
  editor_id: number | null;
  changed_at: string;
  snapshot?: Automation;
}

export type ModelPolicyState = 'enabled' | 'disabled' | 'delegate_to_default' | 'unconfigured';

/** An enterprise's Copilot model policy, which applies when it sets model policy through enterprise teams. */
export interface EnterpriseModelPolicies {
  default_availability?: { policy_state: 'enabled' | 'disabled' | 'delegate_to_organizations' };
  models: {
    model_name: string;
    display_name: string;
    policy_state:
      | 'enabled'
      | 'disabled'
      | 'delegate_to_teams_and_apps'
      | 'delegate_to_organizations'
      | 'delegate_to_default'
      | 'unconfigured';
  }[];
}

export interface ModelPolicies {
  default_availability: { policy_state: 'enabled' | 'disabled'; editable: boolean };
  models: { model_name: string; display_name: string; policy_state: ModelPolicyState }[];
}
