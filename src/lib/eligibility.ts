import type { Repository, RepoVisibility } from '../api/types';

export interface Eligibility {
  eligible: boolean;
  reason?: string;
}

export function visibilityOf(repo: Repository): RepoVisibility {
  return repo.visibility ?? (repo.private ? 'private' : 'public');
}

/** `undefined` when GitHub didn't report permissions for this token. */
export function hasWriteAccess(repo: Repository): boolean | undefined {
  const permissions = repo.permissions;
  if (!permissions) return undefined;
  return Boolean(permissions.admin || permissions.maintain || permissions.push);
}

/** Rules from GitHub's automation prerequisites plus the write access every automation endpoint requires. */
export function repoEligibility(repo: Repository): Eligibility {
  if (repo.archived) return { eligible: false, reason: 'Archived (read-only)' };
  if (repo.disabled) return { eligible: false, reason: 'Disabled' };
  if (visibilityOf(repo) === 'public') {
    return { eligible: false, reason: 'Public — automations need a private or internal repository' };
  }
  if (hasWriteAccess(repo) === false) return { eligible: false, reason: 'You don’t have write access' };
  return { eligible: true };
}

export function accessLabel(repo: Repository): string {
  const permissions = repo.permissions;
  if (!permissions) return 'Unknown';
  if (permissions.admin) return 'Admin';
  if (permissions.maintain) return 'Maintain';
  if (permissions.push) return 'Write';
  if (permissions.triage) return 'Triage';
  if (permissions.pull) return 'Read';
  return 'None';
}
