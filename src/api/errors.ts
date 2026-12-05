import { CompanionUnavailableError, companionOrigin, GitHubApiError, isAbortError, isHostedCopy } from './client';

const PERMISSION_LABELS: Record<string, string> = {
  agent_tasks: 'Agent tasks',
  metadata: 'Metadata',
  contents: 'Contents',
  administration: 'Administration',
  members: 'Members',
};

/** Formats `x-accepted-github-permissions` (for example `agent_tasks=write`) for people. */
export function formatPermissions(header: string): string {
  return header
    .split(/[;,]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [name = '', level] = entry.split('=');
      const label = PERMISSION_LABELS[name] ?? name.replace(/_/g, ' ');
      return level ? `${label} (${level})` : label;
    })
    .join(', ');
}

export type ErrorContext = 'general' | 'automations' | 'organization';

/** Turns any failure into a short, actionable sentence. Never includes the token. */
export function describeError(error: unknown, context: ErrorContext = 'general'): string {
  if (isAbortError(error)) return 'Cancelled.';
  if (error instanceof CompanionUnavailableError) {
    if (isHostedCopy()) {
      return `Could not reach the API companion at ${companionOrigin()}. Start it on this computer with npm run local, and allow access to apps on this device if your browser asks.`;
    }
    return 'Could not reach the local API companion. Make sure the app is still running (npm run dev).';
  }
  if (!(error instanceof GitHubApiError)) return error instanceof Error ? error.message : String(error);
  if (error.fromCompanion) return error.message;

  const requestId = error.requestId ? ` Request ID: ${error.requestId}.` : '';
  if (error.status === 401) return 'GitHub rejected the token. It may be invalid, expired, or revoked.';
  if (error.ssoUrl) return 'Authorize this token for SAML single sign-on in this organization, then try again.';
  if (error.isRateLimited) return 'GitHub rate limit reached. Wait a few minutes, then try again.';
  if (error.status === 403 && error.acceptedPermissions) {
    return `The token is missing permissions: ${formatPermissions(error.acceptedPermissions)}.`;
  }
  if (error.status === 404 && context === 'automations') {
    return 'Not found. This token can’t access the repository, or automations aren’t available in it.';
  }
  if (error.status === 404 && context === 'organization') {
    return 'Organization not found, or this token can’t see it.';
  }
  if (error.status === 422) {
    return `GitHub rejected the request: ${[error.message, ...error.details].join(' — ')}`;
  }
  if (error.status >= 500) return `GitHub had a problem completing the request (HTTP ${error.status}).${requestId}`;
  return `${error.message} (HTTP ${error.status}).${requestId}`;
}

export function isAuthenticationError(error: unknown): boolean {
  return error instanceof GitHubApiError && !error.fromCompanion && error.status === 401;
}

/** Errors that will likely repeat for every repository, so a bulk run should pause for review. */
export function isConfigurationError(error: unknown): boolean {
  return (
    error instanceof GitHubApiError &&
    !error.fromCompanion &&
    (error.status === 422 || (error.status === 403 && error.acceptedPermissions !== undefined))
  );
}

export function isNotFound(error: unknown): boolean {
  return error instanceof GitHubApiError && !error.fromCompanion && error.status === 404;
}
