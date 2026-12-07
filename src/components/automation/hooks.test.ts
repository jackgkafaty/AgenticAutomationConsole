import { describe, expect, it } from 'vitest';
import { GitHubApiError } from '../../api/client';
import { CLOUD_AGENT_MODELS } from '../../lib/models';
import { type ModelCatalog, policyNotice, unverifiedModelWarning } from './hooks';

describe('model availability', () => {
  it('says when the enterprise sets model policy through enterprise teams, instead of blaming the token', () => {
    // GitHub's answer for an organization whose enterprise uses enterprise teams for model policy.
    const error = new GitHubApiError(404, new Headers(), { message: 'Organization model policies are unavailable in enterprise-teams mode' });

    const notice = policyNotice('octo-org', error);

    expect(notice).toContain('through enterprise teams');
    expect(notice).not.toContain('Only organization owners');
  });

  it('warns about a model it can’t confirm, but never about Copilot Fusion or a policy it read', () => {
    const unread: ModelCatalog = { status: 'ready', source: 'published', options: CLOUD_AGENT_MODELS, disabled: [] };

    expect(unverifiedModelWarning(unread, 'mai-code-2-flash')).toContain('MAI Code 2 Flash');
    expect(unverifiedModelWarning(unread, '')).toBeNull();
    expect(unverifiedModelWarning({ ...unread, source: 'policy' }, 'mai-code-2-flash')).toBeNull();
  });
});
