import { clockTime } from '../lib/format';
import { CompanionUnavailableError, GitHubApiError, isAbortError } from './client';

const PERMISSION_LABELS: Record<string, string> = {
  agent_tasks: 'Agent tasks',
  metadata: 'Metadata',
  contents: 'Contents',
  administration: 'Administration',
  members: 'Members',
  organization_custom_properties: 'Custom properties (organization)',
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

export type ErrorContext = 'general' | 'automations' | 'organization' | 'properties';

/** What a rate limit means for the person, and when to try again. */
function rateLimitMessage(error: GitHubApiError): string {
  const { remaining, limit, resetAt, retryAfterSeconds } = error.rateLimit;
  if (remaining === 0 && resetAt !== undefined) {
    const requests = limit ? `${limit.toLocaleString()} requests` : 'requests';
    return `This token’s ${requests} for the hour are used up, so GitHub refuses it until ${clockTime(resetAt * 1000)}. The limit is shared with everything signed in as you, such as GitHub CLI. Try again then.`;
  }
  const wait = retryAfterSeconds !== undefined ? `${retryAfterSeconds.toLocaleString()} seconds` : 'a minute';
  return `GitHub asked for fewer requests at once. Wait ${wait}, then try again.`;
}

/**
 * Why GitHub refused a custom property change. It answers 404, not 403, when the token lacks admin:org, and names the
 * scope it wanted, so the person learns what to fix rather than that something wasn't found.
 */
function propertyAccessMessage(error: GitHubApiError): string {
  const wanted = error.acceptedOAuthScopes ?? [];
  const held = error.oauthScopes;
  if (held && wanted.length > 0 && !wanted.some((scope) => held.includes(scope))) {
    return `This sign-in doesn’t have the ${wanted.join(' or ')} scope GitHub requires to change custom properties. This console is meant for organization owners: sign out and sign in again with GitHub, or use a classic token with admin:org.`;
  }
  if (error.acceptedPermissions) {
    return `The token is missing permissions: ${formatPermissions(error.acceptedPermissions)}. Changing custom properties takes an organization owner.`;
  }
  return 'GitHub refused the change. Only organization owners, or people granted custom property permissions in the organization, can change custom properties.';
}

/** Turns any failure into a short, actionable sentence. Never includes the token. */
export function describeError(error: unknown, context: ErrorContext = 'general'): string {
  if (isAbortError(error)) return 'Cancelled.';
  if (error instanceof CompanionUnavailableError) {
    return 'Could not reach the app’s local server. Make sure it’s still running (npm run dev).';
  }
  if (!(error instanceof GitHubApiError)) return error instanceof Error ? error.message : String(error);
  if (error.fromCompanion) return error.message;

  const requestId = error.requestId ? ` Request ID: ${error.requestId}.` : '';
  if (error.status === 401) return 'GitHub rejected the token. It may be invalid, expired, or revoked.';
  if (error.ssoUrl) return 'Authorize this token for SAML single sign-on in this organization, then try again.';
  if (error.isRateLimited) return rateLimitMessage(error);
  if (context === 'properties' && (error.status === 403 || error.status === 404)) return propertyAccessMessage(error);
  if (error.status === 403 && /OAuth App access restrictions/i.test(error.message)) {
    return 'This organization hasn’t approved the console’s GitHub sign-in. An organization owner can approve Agentic Automation Console under Third-party access in the organization’s settings, or you can sign in with a token.';
  }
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
