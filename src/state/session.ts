import { createContext, useContext } from 'react';
import type { GitHubClient } from '../api/client';
import type { CustomPropertyDefinition, GitHubOrg, GitHubUser, PropertyValue, Repository } from '../api/types';
import type { BranchProtection } from './useBranchProtection';

export type TokenKind = 'fine-grained' | 'classic' | 'oauth' | 'github-app' | 'unknown';

export function tokenKind(token: string): TokenKind {
  if (token.startsWith('github_pat_')) return 'fine-grained';
  if (token.startsWith('ghp_')) return 'classic';
  if (token.startsWith('gho_')) return 'oauth';
  if (token.startsWith('ghu_')) return 'github-app';
  return 'unknown';
}

export const TOKEN_KIND_LABELS: Record<TokenKind, string> = {
  'fine-grained': 'Fine-grained token',
  classic: 'Classic token',
  oauth: 'OAuth token',
  'github-app': 'GitHub App user token',
  unknown: 'Token',
};

/** Who is signed in and how, before an organization is chosen. */
export interface Account {
  client: GitHubClient;
  user: GitHubUser;
  tokenKind: TokenKind;
  /** OAuth scopes reported by GitHub, or `null` for tokens without scopes (fine-grained). */
  oauthScopes: string[] | null;
  /** Signed in with GitHub, or with a pasted token. */
  via: 'github' | 'token';
}

export interface Session extends Account {
  org: GitHubOrg;
}

export interface RepoState {
  status: 'loading' | 'ready' | 'error';
  repos: Repository[];
  page: number;
  lastPage?: number;
  error?: string;
}

/** The organization's custom property definitions, read once per sign-in and kept current as they're changed here. */
export interface PropertySchemaState {
  status: 'loading' | 'ready' | 'error';
  definitions: CustomPropertyDefinition[];
  error?: string;
  /** Set while values are read again from GitHub. */
  refreshingValues: boolean;
  valuesError?: string;
}

export interface PropertyStore {
  schema: PropertySchemaState;
  /** Reads the definitions again; GitHub answers 304 for free when nothing changed. */
  refresh: () => Promise<void>;
  /** Puts a definition GitHub just saved into the list. */
  saved: (definition: CustomPropertyDefinition) => void;
  /** Drops a deleted definition, and its values from every repository. */
  removed: (name: string) => void;
  /** Replaces the values of repositories that were just written, by repository ID. */
  applyValues: (values: ReadonlyMap<number, Record<string, PropertyValue>>) => void;
  /** Reads every repository's values again, for changes made outside this console or that follow from a new default. */
  refreshValues: () => Promise<void>;
}

export interface SessionContextValue {
  session: Session;
  repos: RepoState;
  reloadRepos: () => void;
  /** Which repositories have branch protection, checked as they're shown. */
  protection: BranchProtection;
  properties: PropertyStore;
  /** Marks a bulk run as active so the app blocks navigation away from it. */
  setBusy: (busy: boolean) => void;
}

export const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside a SessionProvider.');
  return value;
}
