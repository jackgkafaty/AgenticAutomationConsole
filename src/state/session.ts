import { createContext, useContext } from 'react';
import type { GitHubClient } from '../api/client';
import type { GitHubOrg, GitHubUser, Repository } from '../api/types';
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

export interface Session {
  client: GitHubClient;
  user: GitHubUser;
  org: GitHubOrg;
  tokenKind: TokenKind;
  /** OAuth scopes reported by GitHub, or `null` for tokens without scopes (fine-grained). */
  oauthScopes: string[] | null;
}

export interface RepoState {
  status: 'loading' | 'ready' | 'error';
  repos: Repository[];
  page: number;
  lastPage?: number;
  error?: string;
}

export interface SessionContextValue {
  session: Session;
  repos: RepoState;
  reloadRepos: () => void;
  /** Which repositories have branch protection, checked as they're shown. */
  protection: BranchProtection;
  /** Marks a bulk run as active so the app blocks navigation away from it. */
  setBusy: (busy: boolean) => void;
}

export const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside a SessionProvider.');
  return value;
}
